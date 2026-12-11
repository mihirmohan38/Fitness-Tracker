import { Program } from "@/components/program";
import { isHostedRuntime } from "@/lib/server/current-user";

export default function Page() { return <Program canSignOut={isHostedRuntime()} />; }
