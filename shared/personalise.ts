/**
 * Replaces generic phrases in a talk track with the prospect's name, as the original
 * tool did ("your environment" -> "Acme's environment"). Returns the text unchanged
 * when there is no prospect name.
 */
const RULES: [RegExp, (name: string) => string][] = [
  [/\byour Active Directory\b/gi, (n) => `${n}'s Active Directory`],
  [/\byour Entra ID\b/gi, (n) => `${n}'s Entra ID`],
  [/\byour IT team\b/gi, (n) => `the IT team at ${n}`],
  [/\byour environment\b/gi, (n) => `${n}'s environment`],
  [/\byour team\b/gi, (n) => `your team at ${n}`],
  [/\byour organisation\b/gi, (n) => n],
  [/\byour organization\b/gi, (n) => n],
  [/\byour clients\b/gi, (n) => `${n}'s clients`],
  [/\byour infrastructure\b/gi, (n) => `${n}'s infrastructure`],
  [/\byour AD\b/g, (n) => `${n}'s AD`],
  [/\byour file servers\b/gi, (n) => `${n}'s file servers`],
  [/\byour endpoints\b/gi, (n) => `${n}'s endpoints`],
  [/\byour data\b/gi, (n) => `${n}'s data`],
];

export function personalise(text: string, prospectName: string): string {
  const name = prospectName.trim();
  if (!name) return text;
  return RULES.reduce((acc, [re, to]) => acc.replace(re, to(name)), text);
}
