import { ArrowUpRight, LogIn } from "lucide-react";
import { headers } from "next/headers";
import { rootDomain } from "../lib/middleware";
import { Brand, ClinicArt } from "./brand";

export default async function Home() {
  const port = (await headers()).get("host")?.match(/:\d+$/)?.[0] ?? "";
  const root = rootDomain();
  const login = `//app.${root}${port}/login`;
  return (
    <div className="wrap">
      <header className="mast">
        <Brand />
        <a className="text-link" href={login}>Staff sign in <LogIn size={17} /></a>
      </header>
      <main className="hero home">
        <div>
          <p className="eyebrow">Maharashtra · महाराष्ट्र</p>
          <h1>Know your clinic before you visit.</h1>
          <p>Find consultation hours, doctors and standard service rates on your clinic’s page. Read in English, मराठी or हिन्दी.</p>
          {root === "localhost" && (
            <a className="button light" href={`//dr-deshmukh.localhost${port}/`}>
              Visit the demo clinic <ArrowUpRight size={18} />
            </a>
          )}
        </div>
        <ClinicArt />
      </main>
    </div>
  );
}
