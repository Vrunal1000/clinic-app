"""Recompute all staging decisions against the current draft, including off-screen rows."""

import hashlib
import re
from collections import Counter
from decimal import Decimal
from unicodedata import normalize

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text

from app.models import Establishment, Practitioner, TariffItem, TariffVersion
from app.schemas import TariffWrite
from app.schemas.review import DisplayRate, ReviewRow
from app.services.ai.rules import clinical_flags, parse_price

EDIT_FIELDS = ("code", "category", "name_en", "name_mr", "name_hi", "price_text")
RATE_FIELDS = EDIT_FIELDS[:-1]


def key(value):
    return normalize("NFC", " ".join(value.split())).casefold()


def suggested_code(fields, occupied):
    identity = "|".join(key(fields[k] or "") for k in ("category", "name_en", "name_mr", "name_hi"))
    base = "IMP-" + hashlib.sha256(identity.encode()).hexdigest()[:12].upper()
    code = base
    n = 1
    while key(code) in occupied:
        n += 1
        code = f"{base}-{n}"
    return code


def columns(fields, old):
    """Project only editable fields, preserving negotiated bounds and clinic descriptions."""
    amount = parse_price(fields["price_text"])
    if amount is None or not all(fields[k] for k in RATE_FIELDS):
        return None
    props = {k: fields[k] for k in RATE_FIELDS}
    if old:
        props.update(min_rate_inr=old.min_rate_inr, max_rate_inr=old.max_rate_inr)
    try:
        rate = TariffWrite(**props, standard_rate_inr=Decimal(amount).scaleb(-2))
    except ValidationError:
        return None
    return {k: v for k, v in rate.columns().items() if k in (*RATE_FIELDS, "standard_rate_paise")}


def evaluate(records, existing):
    by_code = {key(item.code): item for item in existing}
    existing_names = {key(item.name_en) for item in existing}
    occupied = set(by_code)
    values = []
    for record in records:
        raw = record["edit"] or record["source"]
        fields = {k: raw.get(k) or (None if k == "category" else "") for k in EDIT_FIELDS}
        if fields["code"]:
            occupied.add(key(fields["code"]))
        values.append(fields)
    codes = Counter(key(v["code"]) for r, v in zip(records, values, strict=True) if r["selected"])
    names = Counter(
        key(v["name_en"]) for r, v in zip(records, values, strict=True) if r["selected"]
    )
    rows = []
    for record, fields in zip(records, values, strict=True):
        source = record["source"]
        # Edits can repair validation errors, but cannot erase the need to check the source.
        flags = set(source.get("flags", []))
        if record["edit"]:
            flags.discard("protected_term")
            if not record["approved"]:
                flags.add("confirm_edit")
        if not fields["code"]:
            fields["code"] = suggested_code(fields, occupied)
            occupied.add(key(fields["code"]))
        code = key(fields["code"])
        old = by_code.get(code)
        name = key(fields["name_en"])
        if names[name] > 1 or (not old and name in existing_names):
            flags.add("duplicate_name")
        if codes[code] > 1:
            flags.add("duplicate_code")
        attrs = columns(fields, old)
        if not attrs:
            flags.add("check_names_category_price_and_bounds")
        elif attrs["standard_rate_paise"] == 0:
            flags.add("zero_price")
        flags.update(clinical_flags(fields["name_en"], fields["name_mr"], fields["name_hi"]))
        blocked = not attrs or codes[code] > 1 or "protected_term" in flags
        action = "add"
        if old:
            action = (
                "unchanged"
                if attrs and all(getattr(old, k) == v for k, v in attrs.items())
                else "update"
            )
            if not old.is_active or old.code != fields["code"]:
                flags.add("archived_or_case_conflict")
                blocked = True
            if action == "update":
                flags.add("confirm_replacement")
        selected = record["selected"]
        approved = selected and record["approved"] and not blocked
        rows.append(
            ReviewRow(
                **fields,
                id=record["id"],
                selected=selected,
                approved=approved,
                source_text=source["source_text"],
                source_page=source.get("source_page"),
                translated=source.get("translated", []),
                transliteration_mr=source.get("transliteration_mr", ""),
                transliteration_hi=source.get("transliteration_hi", ""),
                flags=sorted(flags),
                eligible=selected and not approved and not flags and not blocked,
                action=action if selected else "exclude",
            )
        )
    return rows


def counts(rows):
    n = Counter(r.action for r in rows)
    return dict(
        total=len(rows),
        excluded=n["exclude"],
        selected=len(rows) - n["exclude"],
        unresolved=sum(r.selected and not r.approved for r in rows),
        eligible=sum(r.eligible for r in rows),
        added=n["add"],
        updated=n["update"],
        unchanged=n["unchanged"],
    )


async def versions(db, tenant):
    versions = {
        v.status: v
        for v in await db.scalars(
            select(TariffVersion).where(
                TariffVersion.establishment_id == tenant,
                TariffVersion.status.in_(["draft", "published"]),
            )
        )
    }
    if "draft" not in versions:
        raise HTTPException(409, "No editable draft.")
    return versions["draft"], versions.get("published")


async def draft_items(db, tenant, version_id):
    return list(
        await db.scalars(
            select(TariffItem).where(
                TariffItem.establishment_id == tenant, TariffItem.version_id == version_id
            )
        )
    )


async def staging(db, job):
    records = (
        (
            await db.execute(
                text("""SELECT id,source,edit,selected,approved
        FROM clinic.import_rows WHERE job_id=:job ORDER BY position"""),
                {"job": job["id"]},
            )
        )
        .mappings()
        .all()
    )
    existing = await draft_items(db, job["establishment_id"], job["version_id"])
    return evaluate(records, existing), existing


async def warnings(db, tenant, rows=None):
    clinic = await db.get(Establishment, tenant)
    doctors = list(
        await db.scalars(
            select(Practitioner).where(
                Practitioner.establishment_id == tenant, Practitioner.is_active
            )
        )
    )
    evidence = key(" ".join(r.source_text for r in rows)) if rows else ""
    issues = []

    def check(label, value, phone=False):
        if not (value or "").strip():
            issues.append(f"{label}: missing on file.")
        elif evidence:
            present = key(value) in evidence
            if phone:
                present = re.sub(r"\D", "", value) in re.sub(r"\D", "", evidence)
            if not present:
                issues.append(f"{label}: on file, not found in extracted text. Check the original.")

    check("Emergency contact", clinic.emergency_phone, True)
    check("Establishment registration", clinic.registration_number)
    if not doctors:
        issues.append("No active practitioner on file. Check whether a doctor listing applies.")
    for doctor in doctors:
        check(f"{doctor.full_name} — council", doctor.council_name)
        check(f"{doctor.full_name} — council registration", doctor.council_reg_number)
    return issues


def published_fields(items):
    return {
        item.code: DisplayRate(
            **{k: getattr(item, k) for k in DisplayRate.model_fields if k != "standard_rate_inr"},
            standard_rate_inr=format(item.standard_rate_inr, ".2f"),
        )
        for item in items
        if item.is_active
    }
