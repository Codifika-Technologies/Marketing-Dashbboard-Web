export type ContactCandidate = {
  email: string;
  name: string;
  company: string;
  suggested: boolean;
  suggestedFields?: ('name' | 'company')[];
};
export type ContactImport = {
  contacts: ContactCandidate[];
  emails: string[];
  duplicates: number;
  invalid: number;
};
export function suggestContact(email: string): ContactCandidate;
export function parseContactRows(rows: unknown[][]): ContactImport;
export function parseContactText(text: string, structured?: boolean): ContactImport;
