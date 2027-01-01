import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted">The link may be old, or the page was moved.</p>
      <Link href="/" className="text-sm text-link hover:underline">
        Go to Home
      </Link>
    </main>
  );
}
