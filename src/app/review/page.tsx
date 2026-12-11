import { Review } from "@/components/evidence";
import { requestToday } from "@/lib/server/request-today";

export default async function Page() { return <Review today={await requestToday()} />; }
