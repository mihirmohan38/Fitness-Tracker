import { Today } from "@/components/today";

export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const date = (await searchParams).date;
  return <Today initialDate={date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined} />;
}
