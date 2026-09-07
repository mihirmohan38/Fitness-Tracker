import { History } from "@/components/evidence";
export default async function Page({ searchParams }: { searchParams: Promise<{ exercise?: string }> }) { return <History exercise={(await searchParams).exercise} />; }
