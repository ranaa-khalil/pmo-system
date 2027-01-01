import View from "./view";

// Static build: one shell page; the real id is read from the address (see lib/route-id).
export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <View />;
}
