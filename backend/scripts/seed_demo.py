"""Local-only fixture. Run from backend/ with DEMO_PASSWORD supplied by the operator."""

import asyncio
import os
from datetime import date, timedelta
from uuid import NAMESPACE_DNS, uuid5

from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import settings
from app.core.security import passwords
from app.db.session import set_context
from app.models import Establishment, Practitioner, TariffItem, User
from app.schemas import TariffWrite
from app.services.records import draft_id, publish

SLUG = "dr-deshmukh"
HOST = "deshmukh.example.test"
TENANT = uuid5(NAMESPACE_DNS, HOST)
SECOND_SLUG = "dr-patil"
SECOND_TENANT = uuid5(NAMESPACE_DNS, "patil.example.test")
SECOND_OWNER = ("owner@patil.test", "Dr. Meera Patil", "clinic_owner")
USERS = (
    ("owner@deshmukh.test", "Dr. Anagha Deshmukh", "clinic_owner"),
    ("staff@deshmukh.test", "Demo Reception", "staff"),
    ("admin@platform.test", "Demo Provisioning", "superadmin"),
)

# Code, rupees, English, Marathi, Hindi. Prices are illustrative, not quotations.
RATES = (
    ("OPD-01", 500, "First consultation", "पहिली सल्लामसलत", "पहला परामर्श"),
    ("OPD-02", 300, "Follow-up consultation", "पुनर्भेट व सल्ला", "अनुवर्ती परामर्श"),
    ("OPD-03", 600, "Paediatric consultation", "बालरोगतज्ज्ञांचा सल्ला", "बाल रोग विशेषज्ञ से परामर्श"),
    ("PRO-01", 250, "Wound dressing", "जखमेची मलमपट्टी", "घाव की मरहम-पट्टी"),
    ("PRO-02", 150, "Nebulisation", "नेब्युलायझेशन", "नेबुलाइज़ेशन"),
    (
        "LAB-01",
        350,
        "Complete blood count (CBC)",
        "संपूर्ण रक्तपेशी मोजणी (सीबीसी)",
        "पूर्ण रक्त गणना (सीबीसी)",
    ),
    ("LAB-02", 100, "Fasting blood glucose", "उपाशीपोटी रक्तातील साखर", "खाली पेट रक्त शर्करा"),
    ("LAB-03", 100, "Postprandial blood glucose", "जेवणानंतर रक्तातील साखर", "भोजन के बाद रक्त शर्करा"),
    (
        "LAB-04",
        550,
        "Glycated haemoglobin (HbA1c)",
        "ग्लायकेटेड हिमोग्लोबिन (HbA1c)",
        "ग्लाइकेटेड हीमोग्लोबिन (HbA1c)",
    ),
    ("LAB-05", 650, "Lipid profile", "रक्तातील स्निग्ध पदार्थांची तपासणी", "रक्त लिपिड प्रोफ़ाइल"),
    (
        "LAB-06",
        750,
        "Liver function tests (LFT)",
        "यकृत कार्य तपासण्या (LFT)",
        "यकृत कार्य परीक्षण (LFT)",
    ),
    (
        "LAB-07",
        700,
        "Kidney function tests (KFT)",
        "मूत्रपिंड कार्य तपासण्या (KFT)",
        "गुर्दे के कार्य की जाँच (KFT)",
    ),
    ("LAB-08", 150, "Routine urine examination", "लघवीची नियमित तपासणी", "मूत्र की सामान्य जाँच"),
    (
        "LAB-09",
        300,
        "Thyroid-stimulating hormone (TSH)",
        "थायरॉईड उत्तेजक संप्रेरक (TSH)",
        "थायरॉइड उत्तेजक हार्मोन (TSH)",
    ),
    (
        "ECG-01",
        350,
        "Resting electrocardiogram (ECG)",
        "विश्रांतीतील हृदयविद्युत आलेख (ईसीजी)",
        "आराम की अवस्था में इलेक्ट्रोकार्डियोग्राम (ईसीजी)",
    ),
)

DETAILS = {
    "OPD": ("consultation", "Per visit", "प्रति भेट", "प्रति परामर्श"),
    "PRO": (
        "procedure",
        "Per sitting; medicines excluded",
        "प्रति सत्र; औषधे वगळून",
        "प्रति सत्र; दवाओं का शुल्क अलग",
    ),
    "LAB": (
        "investigation",
        "Per test or panel",
        "प्रति तपासणी किंवा चाचणी संच",
        "प्रति जाँच या जाँच समूह",
    ),
    "ECG": ("investigation", "One 12-lead recording", "एक १२-लीड नोंद", "एक १२-लीड रिकॉर्डिंग"),
}


def demo_rates():
    for code, price, en, mr, hi in RATES:
        category, den, dmr, dhi = DETAILS[code.split("-")[0]]
        yield TariffWrite(
            category=category,
            code=code,
            standard_rate_inr=price,
            name_en=en,
            name_mr=mr,
            name_hi=hi,
            description_en=den,
            description_mr=dmr,
            description_hi=dhi,
        )


async def populate_users(db, tenant, users, password):
    for email, name, role in users:
        uid = uuid5(tenant, email)
        account = await db.get(User, uid)
        if account is None:
            account = User(
                id=uid,
                email=email,
                full_name=name,
                role=role,
                establishment_id=None if role == "superadmin" else tenant,
            )
            db.add(account)
            account.hashed_password = passwords.hash(password)
        elif account.email != email or account.role != role:
            raise ValueError("Fixture user collision")
        elif not passwords.verify(password, account.hashed_password):
            account.hashed_password = passwords.hash(password)
    await db.flush()


async def populate_second(db: AsyncSession, password: str):
    """An expired registration, a legacy document link and intentionally partial translations."""
    existing = await db.get(Establishment, SECOND_TENANT)
    if existing and existing.slug != SECOND_SLUG:
        raise ValueError("Fixture identity collision")
    if not existing:
        db.add(
            Establishment(
                id=SECOND_TENANT,
                slug=SECOND_SLUG,
                name_en="Dr. Patil Family Clinic",
                name_mr="डॉ. पाटील कुटुंब चिकित्सालय",
                facility_type="Clinic",
                medicine_system="Allopathy",
                registration_status="permanent",
                registration_number="DEMO-NMC-002",
                registration_issued_on=date(2020, 1, 1),
                registration_valid_until=date(2024, 12, 31),
                certificate_file_url="https://legacy.example.test/patil.pdf",
                address="Demo Road, Nashik",
                district="Nashik",
                opening_hours="Monday to Friday, 10 am – 2 pm",
                translations={"mr": {"district": "नाशिक", "address": "डेमो रोड, नाशिक"}},
                is_published=True,
            )
        )
        await db.flush()
    await populate_users(db, SECOND_TENANT, (SECOND_OWNER,), password)
    if existing:
        return
    await set_context(db, uuid5(SECOND_TENANT, SECOND_OWNER[0]), SECOND_TENANT)
    db.add(
        Practitioner(
            establishment_id=SECOND_TENANT,
            full_name=SECOND_OWNER[1],
            qualifications="MBBS",
            council_name="Maharashtra Medical Council (demo only)",
            council_reg_number="DEMO-MMC-003",
            consultation_timings=[{"days": "Mon – Fri", "hours": "10 am – 2 pm"}],
            translations={"mr": {"full_name": "डॉ. मीरा पाटील"}},
        )
    )
    db.add(
        TariffItem(
            establishment_id=SECOND_TENANT,
            version_id=await draft_id(db, SECOND_TENANT),
            category="consultation",
            code="FAM-01",
            name_en="Family medicine consultation",
            name_mr="कौटुंबिक वैद्यकीय सल्ला",
            name_hi="पारिवारिक चिकित्सा परामर्श",
            standard_rate_paise=40000,
        )
    )
    await db.flush()
    await publish(db, SECOND_TENANT)


async def populate(db: AsyncSession, password: str):
    await db.execute(text("SELECT pg_advisory_xact_lock(2253091)"))
    existing = await db.get(Establishment, TENANT)
    if existing and existing.slug != SLUG:
        raise ValueError("Fixture identity collision")
    if not existing:
        db.add(
            Establishment(
                id=TENANT,
                slug=SLUG,
                custom_domain=HOST,
                domain_verified_at=text("now()"),
                name_en="Dr. Deshmukh PolyClinic & Diagnostics, Pimple Gurav, Pimpri-Chinchwad",
                name_mr="डॉ. देशमुख पॉलिक्लिनिक व निदान केंद्र, पिंपळे गुरव, पिंपरी-चिंचवड",
                name_hi="डॉ. देशमुख पॉलीक्लिनिक और जाँच केंद्र, पिंपले गुरव, पिंपरी-चिंचवड़",
                facility_type="Polyclinic",
                medicine_system="Allopathy",
                registration_status="provisional",
                registration_number="DEMO-PCMC-001",
                registration_issued_on=date.today() - timedelta(days=215),
                registration_valid_until=date.today() + timedelta(days=150),
                address="Demo Plaza, Kate Puram Chowk, Pimple Gurav, Pimpri-Chinchwad 411061",
                district="Pune",
                municipal_body="Pimpri-Chinchwad Municipal Corporation",
                opening_hours="Monday to Saturday, 9 am – 1 pm and 5 pm – 8 pm",
                phone="020 0000 0000",
                whatsapp="912000000002",
                emergency_phone="020 0000 0001",
                grievance_officer_name="Demo Reception Manager",
                grievance_officer_contact="help@deshmukh.test",
                grievance_instructions="Ask at reception for the complaint register.",
                translations={
                    "mr": {
                        "address": "डेमो प्लाझा, काटे पुरम चौक, पिंपळे गुरव, पिंपरी-चिंचवड 411061",
                        "district": "पुणे",
                        "municipal_body": "पिंपरी-चिंचवड महानगरपालिका",
                        "opening_hours": "सोमवार ते शनिवार, सकाळी ९ ते दुपारी १ व सायंकाळी ५ ते रात्री ८",
                        "grievance_officer_name": "डेमो स्वागत कक्ष व्यवस्थापक",
                        "grievance_instructions": "तक्रार नोंदवहीसाठी स्वागत कक्षात विचारा.",
                        "medicine_system": "ॲलोपॅथी",
                        "facility_type": "पॉलिक्लिनिक",
                    },
                    "hi": {
                        "address": "डेमो प्लाज़ा, काटे पुरम चौक, पिंपले गुरव, पिंपरी-चिंचवड़ 411061",
                        "district": "पुणे",
                        "municipal_body": "पिंपरी-चिंचवड़ नगर निगम",
                        "opening_hours": "सोमवार से शनिवार, सुबह ९ से दोपहर १ और शाम ५ से रात ८ बजे तक",
                        "grievance_officer_name": "डेमो स्वागत कक्ष प्रबंधक",
                        "grievance_instructions": "शिकायत रजिस्टर के लिए स्वागत कक्ष में पूछें।",
                        "medicine_system": "एलोपैथी",
                        "facility_type": "पॉलीक्लिनिक",
                    },
                },
                subscription_tier="practice",
                is_published=True,
            )
        )
        await db.flush()
    await populate_users(db, TENANT, USERS, password)
    await populate_second(db, password)
    if existing:
        return
    await set_context(db, uuid5(TENANT, USERS[0][0]), TENANT)
    for index, (name, qual, specialty, hours, mr, hi) in enumerate(
        (
            (
                "Dr. Anagha Deshmukh",
                "MBBS, MD (Medicine)",
                "General medicine",
                "9:00 am – 1:00 pm",
                ("डॉ. अनघा देशमुख", "सर्वसाधारण वैद्यक", "सकाळी ९ ते दुपारी १"),
                ("डॉ. अनघा देशमुख", "सामान्य चिकित्सा", "सुबह ९ से दोपहर १ बजे तक"),
            ),
            (
                "Dr. Nikhil Joshi",
                "MBBS, DCH",
                "Paediatrics",
                "5:00 pm – 8:00 pm",
                ("डॉ. निखिल जोशी", "बालरोग", "सायंकाळी ५ ते रात्री ८"),
                ("डॉ. निखिल जोशी", "बाल रोग", "शाम ५ से रात ८ बजे तक"),
            ),
        ),
        1,
    ):
        db.add(
            Practitioner(
                establishment_id=TENANT,
                full_name=name,
                qualifications=qual,
                council_name="Maharashtra Medical Council (demo only)",
                council_reg_number=f"DEMO-MMC-00{index}",
                specialization=specialty,
                consultation_timings=[{"days": "Mon – Sat", "hours": hours}],
                translations={
                    "mr": {
                        "full_name": mr[0],
                        "qualifications": qual,
                        "council_name": "महाराष्ट्र वैद्यकीय परिषद (फक्त डेमो)",
                        "specialization": mr[1],
                        "consultation_timings": [{"days": "सोमवार ते शनिवार", "hours": mr[2]}],
                    },
                    "hi": {
                        "full_name": hi[0],
                        "qualifications": qual,
                        "council_name": "महाराष्ट्र चिकित्सा परिषद (केवल डेमो)",
                        "specialization": hi[1],
                        "consultation_timings": [{"days": "सोमवार से शनिवार", "hours": hi[2]}],
                    },
                },
                display_order=index,
            )
        )
    version = await draft_id(db, TENANT)
    db.add_all(
        TariffItem(establishment_id=TENANT, version_id=version, **rate.columns())
        for rate in demo_rates()
    )
    await db.flush()
    await publish(db, TENANT)


async def seed(url: str, password: str):
    target = make_url(url)
    if (
        settings.environment == "production"
        or target.host not in {"127.0.0.1", "localhost"}
        or target.username != "clinic_migrator"
        or target.query
        or not (target.database == "clinic" or (target.database or "").startswith("clinic_test_"))
    ):
        raise ValueError("Only local standalone demo and test databases are supported")
    if not 12 <= len(password) <= 128:
        raise ValueError("Supply a local DEMO_PASSWORD of 12 to 128 characters")
    engine = create_async_engine(url, hide_parameters=True)
    try:
        async with AsyncSession(engine) as db, db.begin():
            await populate(db, password)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv(".env")
    asyncio.run(
        seed(
            os.getenv(
                "MIGRATION_URL",
                "postgresql+asyncpg://clinic_migrator:local_migrator_only@127.0.0.1:5433/clinic",
            ),
            os.getenv("DEMO_PASSWORD", ""),
        )
    )
    print("Demo ready at http://dr-deshmukh.localhost:3000")
