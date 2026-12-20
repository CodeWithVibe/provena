// All interface text comes from the data dictionary served by GET /api/dictionary.
// This file and every component contain dictionary keys only, never display text.
import { createContext, ReactNode, useContext, useEffect, useState } from "react";

export type Lang = "en" | "zh";
type Entry = { en: string; zh: string };
export type Dictionary = {
  enums: Record<string, Record<string, Entry>>;
  fields: Record<string, Entry>;
  ui: Record<string, Entry>;
  accounts: Record<string, Entry>;
};

type I18n = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, vars?: Record<string, string>) => string;
  enumLabel: (enumName: string, code: string) => string;
  enumValues: (enumName: string) => string[];
  field: (code: string) => string;
  accountName: (accountId: string) => string;
};

const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [dict, setDict] = useState<Dictionary | null>(null);
  const [failed, setFailed] = useState(false);
  const [lang, setLangState] = useState<Lang>((localStorage.getItem("provena.lang") as Lang) || "zh");

  useEffect(() => {
    fetch("/api/dictionary")
      .then((r) => r.json())
      .then(setDict)
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }, [lang]);

  if (failed) return <div className="boot">Cannot reach the server.</div>;
  if (!dict) return <div className="boot" />;

  const pick = (e: Entry | undefined, key: string) => (e ? e[lang] : key);
  const value: I18n = {
    lang,
    setLang: (l) => {
      localStorage.setItem("provena.lang", l);
      setLangState(l);
    },
    t: (key, vars) => {
      let s = pick(dict.ui[key], key);
      for (const [k, v] of Object.entries(vars || {})) s = s.replace(`{${k}}`, v);
      return s.replace(/\{s\}/g, vars && String(vars.n) === "1" ? "" : "s");   // English plural: "{n} version{s}"
    },
    enumLabel: (enumName, code) => pick(dict.enums[enumName]?.[code], code),
    enumValues: (enumName) => Object.keys(dict.enums[enumName] || {}),
    field: (code) => pick(dict.fields[code], code),
    accountName: (id) => pick(dict.accounts[id], id),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("I18nProvider missing");
  return v;
}
