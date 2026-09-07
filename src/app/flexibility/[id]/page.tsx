import { Flexibility } from "@/components/flexibility";
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ start?: string }> }) { const { id } = await params; const { start } = await searchParams; return <Flexibility id={id} startNew={start === "1"} />; }
