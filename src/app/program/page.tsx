import { Program } from "@/components/program";
import { isHostedRuntime } from "@/lib/server/current-user";
import { requestToday } from "@/lib/server/request-today";

export default async function Page() { return <Program canSignOut={isHostedRuntime()} today={await requestToday()} />; }
