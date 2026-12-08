import { EnglishOnly } from "@/components/english-only";

// The coin store is not translated yet: it stays English and left-to-right in every language (like the legal pages).
export default function Layout({ children }: { children: React.ReactNode }) {
  return <EnglishOnly>{children}</EnglishOnly>;
}
