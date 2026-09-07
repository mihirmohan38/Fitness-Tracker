import { Flexibility } from "@/components/flexibility";
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ resume?: string }> }) { const { id } = await params; const { resume } = await searchParams; return <Flexibility id={id} autoResume={resume === "1"} />; }
