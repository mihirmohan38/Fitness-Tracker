import { Program } from "@/components/program";
import { isHostedRuntime } from "@/lib/server/current-user";
import { requestTimeZone } from "@/lib/server/request-time-zone";

export default async function Page() { return <Program canSignOut={isHostedRuntime()} timeZone={await requestTimeZone()} />; }
