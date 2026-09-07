import { HistoryDetail } from "@/components/evidence";
export default async function Page({ params }: { params: Promise<{ date: string }> }) { return <HistoryDetail date={(await params).date} />; }
