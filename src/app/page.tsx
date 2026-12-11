import { Today } from "@/components/today";
import { requestTimeZone } from "@/lib/server/request-time-zone";

export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const requested = (await searchParams).date;
  const date = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : undefined;
  // A requested date needs no time zone; otherwise the browser takes today from its clock in the plan's zone.
  return <Today initialDate={date} timeZone={date ? undefined : await requestTimeZone()} />;
}
