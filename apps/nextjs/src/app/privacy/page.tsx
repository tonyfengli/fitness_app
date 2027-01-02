import type { Metadata } from "next";

/** Google asks for a public page like this before an approval lasts longer than a week (docs/MONDAY-DECK.md) */
export const metadata: Metadata = { title: "Elev8 Decks: privacy", description: "What Elev8 Decks can see in Google Drive, and what it keeps." };

const PARTS = [
  ["What it is", "Elev8 Decks is a private tool of our gym. It makes the slides for the owners' weekly meeting in Google Slides. Only the gym's own team uses it. Members never sign in to it."],
  ["What it can see", "Only the slide decks it made itself, and the folder they are in. It can't see any other file in Google Drive, and no email, contacts or calendar."],
  ["What it does with them", "It makes, reads and changes those decks when the owner asks for it. The words on them go to the AI assistant the owner is working with, and to the log we use to check that assistant's answers. They aren't sold, and aren't used for ads."],
  ["What it keeps", "The decks stay in the owner's Google Drive. Our own records say that a deck was made or changed, and when."],
  ["How to end it", "The owner can take the access away at any time in their Google Account, under Security, third-party access. The decks stay where they are."],
] as const;

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen max-w-2xl px-6 py-12">
      <h1 className="text-3xl font-bold">Elev8 Decks: privacy</h1>
      <p className="mt-2 text-sm text-muted-foreground">January 1, 2027</p>
      {PARTS.map(([title, text]) => (
        <section key={title} className="mt-8">
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="mt-1 leading-relaxed">{text}</p>
        </section>
      ))}
    </main>
  );
}
