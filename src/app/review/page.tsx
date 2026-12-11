import { Review } from "@/components/evidence";
import { requestTimeZone } from "@/lib/server/request-time-zone";

export default async function Page() { return <Review timeZone={await requestTimeZone()} />; }
