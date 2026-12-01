import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Copy, Download, FilePlus2, ImagePlus, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import { showToast } from "../lib/toast";
import { contentPlatformLabel } from "../lib/content-platform";
import { Button, Card, ErrorNotice, PageTitle } from "../components/ui";
import { ResultDetail, ResultSection, ReviewActions, reviewLabels } from "../components/ResultDetail";

function useResultParams() {
  const [params] = useSearchParams();
  return {
    id: params.get("id") || "",
    number: Number(params.get("number")),
    back: params.get("from") === "approved" ? "approved" : "results",
  };
}

function ResultUnavailable({ loading, error, back }: { loading: boolean; error: unknown; back: string }) {
  return <Card><PageTitle title={loading ? "Memuat hasil" : "Hasil tidak ditemukan"}/><Link className="secondary" to={back}>Kembali ke daftar</Link><ErrorNotice error={error}/></Card>;
}

function Usage({ usage }: { usage: any }) {
  if (!usage) return null;
  return <p className="result-usage">Token: input {usage.promptTokens ?? "—"}, output {usage.completionTokens ?? "—"}, total {usage.totalTokens ?? "—"}</p>;
}

async function copyText(value: string) {
  try { await navigator.clipboard.writeText(value); showToast("success", "Hasil disalin."); }
  catch { showToast("error", "Gagal menyalin hasil."); }
}

export function ResearchResultPage() {
  const { id, number, back } = useResultParams();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["research"], queryFn: () => api<any>("/api/content-research") });
  const [error, setError] = useState<unknown>();
  const idea = query.data?.ideas?.find((item: any) => item.id === id);
  const version = idea?.versions?.find((item: any) => item.number === number);
  const backPath = `/research/${back}`;
  const review = async (decision: string, revisionRequest?: string) => {
    try { await api("/api/content-research", { action: "review", id, number, decision, revisionRequest }); await client.invalidateQueries({ queryKey: ["research"] }); setError(undefined); }
    catch (cause) { setError(cause); }
  };
  const rerun = async () => {
    try { await api("/api/content-research", { action: "run_now", id }); await client.invalidateQueries({ queryKey: ["research"] }); setError(undefined); }
    catch (cause) { setError(cause); }
  };
  if (!version) return <ResultUnavailable loading={query.isLoading} error={query.error} back={backPath}/>;
  const result = version.result;
  const lists: [string, string[]][] = [
    ["Wawasan utama", result.keyInsights], ["Target audiens", result.targetAudience],
    ["Masalah audiens", result.painPoints], ["Sudut konten", result.contentAngles],
    ["Ide turunan", result.derivedIdeas], ["Format", result.formats],
  ];
  return <>
    <ResultDetail title={idea.title} back={backPath} backLabel="Kembali ke hasil riset" metadata={[
      { label: "Versi", value: version.number }, { label: "Tinjauan", value: reviewLabels[version.review] || version.review },
      { label: "Model", value: version.model }, { label: "Dibuat", value: new Date(version.createdAt).toLocaleString("id-ID", { timeZone: query.data?.timeZone || "Asia/Makassar" }) },
      { label: "Kategori", value: idea.category }, { label: "Target audiens", value: idea.targetAudience },
      { label: "Tujuan konten", value: contentPlatformLabel(idea.contentPlatform) },
    ]} actions={<>
      <ReviewActions review={version.review} onReview={review}/>
      {version.review === "revision_requested" && idea.versions.at(-1)?.number === number && <Button className="secondary" onClick={rerun}><RotateCcw size={16}/> Jalankan revisi</Button>}
      {version.review === "approved" && <Link className="secondary" to={`/content/new?source=${encodeURIComponent(`${id}:${number}`)}`}><FilePlus2 size={16}/> Buat konten</Link>}
      <Button className="secondary" onClick={() => copyText(JSON.stringify(result, null, 2))}><Copy size={16}/> Salin hasil</Button>
    </>}>
      <ResultSection title="Ringkasan"><p className="whitespace-pre-wrap">{result.summary}</p></ResultSection>
      {lists.map(([title, items]) => items?.length ? <ResultSection key={title} title={title}><ul className="result-list">{items.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></ResultSection> : null)}
      {version.revisionRequest && <ResultSection title="Permintaan revisi"><p className="whitespace-pre-wrap">{version.revisionRequest}</p></ResultSection>}
      <Usage usage={version.usage}/>
    </ResultDetail>
    <ErrorNotice error={error}/>
  </>;
}

export function ContentResultPage() {
  const { id, number, back } = useResultParams();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["content"], queryFn: async () => {
    const [state, research] = await Promise.all([api<any>("/api/content-generator"), api<any>("/api/content-research")]);
    return { state, research };
  } });
  const [error, setError] = useState<unknown>();
  const job = query.data?.state?.jobs?.find((item: any) => item.id === id);
  const version = job?.versions?.find((item: any) => item.number === number);
  const backPath = `/content/${back}`;
  const invoke = async (payload: any) => {
    try { await api("/api/content-generator", payload); await client.invalidateQueries({ queryKey: ["content"] }); setError(undefined); }
    catch (cause) { setError(cause); }
  };
  if (!version) return <ResultUnavailable loading={query.isLoading} error={query.error} back={backPath}/>;
  const result = version.result;
  const plainText = [result.title, ...result.sections.flatMap((section: any) => [section.heading, ...section.paragraphs, ...section.bullets.map((item: string) => `• ${item}`)])].filter(Boolean).join("\n\n");
  return <>
    <ResultDetail title={result.title || job.title} back={backPath} backLabel="Kembali ke hasil konten" metadata={[
      { label: "Versi", value: version.number }, { label: "Tinjauan", value: reviewLabels[version.review] || version.review },
      { label: "Format", value: job.format }, { label: "Model", value: version.model },
      { label: "Sumber riset", value: `${job.source?.researchTitle || "—"} · Versi ${job.source?.version || "—"}` },
      { label: "Dibuat", value: new Date(version.createdAt).toLocaleString("id-ID", { timeZone: query.data?.state?.timeZone || "Asia/Makassar" }) },
    ]} actions={<>
      <ReviewActions review={version.review} onReview={(decision, revisionRequest) => invoke({ action: "review", id, number, decision, revisionRequest })}/>
      {version.review === "revision_requested" && job.versions.at(-1)?.number === number && <Button className="secondary" onClick={() => invoke({ action: "revise", id })}><RotateCcw size={16}/> Jalankan revisi</Button>}
      {version.review === "approved" && <Link className="secondary" to={`/images/new?source=${encodeURIComponent(`${id}:${number}`)}`}><ImagePlus size={16}/> Buat gambar</Link>}
      <Button className="secondary" onClick={() => copyText(plainText)}><Copy size={16}/> Salin konten</Button>
    </>}>
      {result.sections.map((section: any, index: number) => <ResultSection key={index} title={section.heading || `Bagian ${index + 1}`}>
        {section.paragraphs.map((paragraph: string, i: number) => <p key={i} className="whitespace-pre-wrap">{paragraph}</p>)}
        {!!section.bullets.length && <ul className="result-list">{section.bullets.map((item: string, i: number) => <li key={i}>{item}</li>)}</ul>}
      </ResultSection>)}
      {version.revisionRequest && <ResultSection title="Permintaan revisi"><p className="whitespace-pre-wrap">{version.revisionRequest}</p></ResultSection>}
      <Usage usage={version.usage}/>
    </ResultDetail>
    <ErrorNotice error={error}/>
  </>;
}

export function ImageResultPage() {
  const { id, number, back } = useResultParams();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["images"], queryFn: async () => {
    const [images, content] = await Promise.all([api<any>("/api/image-generator"), api<any>("/api/content-generator")]);
    return { images, content };
  } });
  const [error, setError] = useState<unknown>();
  const job = query.data?.images?.jobs?.find((item: any) => item.id === id);
  const version = job?.versions?.find((item: any) => item.number === number);
  const backPath = `/images/${back}`;
  const invoke = async (payload: any) => {
    try { await api("/api/image-generator", payload); await client.invalidateQueries({ queryKey: ["images"] }); setError(undefined); }
    catch (cause) { setError(cause); }
  };
  if (!version) return <ResultUnavailable loading={query.isLoading} error={query.error} back={backPath}/>;
  const fileUrl = `/api/image-generator/file/${encodeURIComponent(id)}/${number}`;
  const imageIndex = version.imageIndex || 1;
  const alternatives = job.versions.filter((item: any) => (item.imageIndex || 1) === imageIndex && (back !== "approved" || item.review === "approved"));
  const position = alternatives.findIndex((item: any) => item.number === number);
  const detailPath = (item: any) => `/images/detail?id=${encodeURIComponent(id)}&number=${item.number}&from=${back}`;
  const slides = Array.from(new Set<number>(job.versions
    .filter((item: any) => back !== "approved" || item.review === "approved")
    .map((item: any) => item.imageIndex || 1))).sort((a, b) => a - b)
    .map((index) => job.versions.filter((item: any) => (item.imageIndex || 1) === index && (back !== "approved" || item.review === "approved")).at(-1));
  const slidePosition = slides.findIndex((item: any) => (item?.imageIndex || 1) === imageIndex);
  return <>
    <ResultDetail title={job.title} back={backPath} backLabel="Kembali ke hasil gambar" metadata={[
      { label: "Gambar", value: `${imageIndex}/${job.count}` }, { label: "Versi", value: version.number },
      { label: "Tinjauan", value: reviewLabels[version.review] || version.review }, { label: "Jenis keluaran", value: job.outputType },
      { label: "Model", value: version.model || "Tanpa model" }, { label: "Rasio", value: job.ratio },
      { label: "Gaya visual", value: job.style }, { label: "Dibuat", value: new Date(version.createdAt).toLocaleString("id-ID", { timeZone: query.data?.images?.timeZone || "Asia/Makassar" }) },
      { label: "Sumber konten", value: job.source ? `${job.source.contentTitle} · Versi ${job.source.version}` : "—" },
      { label: "Master Referensi", value: job.templateSnapshot?.name || "—" },
    ]} actions={<>
      <ReviewActions review={version.review} onReview={(decision, revisionRequest) => invoke({ action: "review", id, number, decision, revisionRequest })}/>
      {version.review === "revision_requested" ? <Button className="secondary" onClick={() => invoke({ action: "regenerate", id, number })}><RotateCcw size={16}/> Jalankan revisi</Button>
        : position === alternatives.length - 1 && <Button className="secondary" onClick={() => invoke({ action: "regenerate", id, imageIndex })}><RotateCcw size={16}/> Buat ulang</Button>}
      <Button className="secondary" onClick={() => copyText(version.finalPrompt)}><Copy size={16}/> Salin prompt</Button>
      {version.filePath && version.mimeType && <a className="secondary" href={`${fileUrl}?download=1`} download={`magetask-${id}-${number}.${version.mimeType === "image/jpeg" ? "jpg" : version.mimeType === "image/webp" ? "webp" : "png"}`}><Download size={16}/> Unduh gambar</a>}
    </>}>
      {version.filePath && version.mimeType && <div className="result-image"><img src={fileUrl} alt={`${job.title}, gambar ${imageIndex} versi ${number}`} referrerPolicy="no-referrer"/></div>}
      {slides.length > 1 && <nav className="result-carousel" aria-label="Gambar dalam pekerjaan">
        {slidePosition > 0 ? <Link className="secondary" to={detailPath(slides[slidePosition - 1])}>Sebelumnya</Link> : <span className="secondary is-disabled">Sebelumnya</span>}
        <span>Gambar {slidePosition + 1} dari {slides.length}</span>
        {slidePosition < slides.length - 1 ? <Link className="secondary" to={detailPath(slides[slidePosition + 1])}>Berikutnya</Link> : <span className="secondary is-disabled">Berikutnya</span>}
      </nav>}
      {alternatives.length > 1 && <nav className="result-versions" aria-label="Versi gambar">{alternatives.map((item: any) => <Link key={item.number} className={item.number === number ? "is-active" : ""} to={detailPath(item)}>Versi {item.number}</Link>)}</nav>}
      <ResultSection title="Prompt gambar"><p className="whitespace-pre-wrap break-words">{version.finalPrompt}</p></ResultSection>
      {version.revisionRequest && <ResultSection title="Permintaan revisi"><p className="whitespace-pre-wrap">{version.revisionRequest}</p></ResultSection>}
      <Usage usage={version.usage}/>
    </ResultDetail>
    <ErrorNotice error={error}/>
  </>;
}
