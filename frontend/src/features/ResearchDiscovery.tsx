import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { showToast } from "../lib/toast";
import { contentPlatformLabel, contentPlatformOptions, type ContentPlatform } from "../lib/content-platform";
import { Button, Card, ErrorNotice, Field, PageTitle } from "../components/ui";

type SearchForm = {
  productName: string;
  productDescription: string;
  targetAudience: string;
  contentPlatform: ContentPlatform;
  model: string;
};
type FoundIdea = { id: string; title: string; description: string; category: string; contentPlatform?: ContentPlatform };
type DiscoveryResult = { ideas: FoundIdea[]; reused: boolean };

export function ResearchDiscovery() {
  const client = useQueryClient();
  const models = useQuery({ queryKey: ["research-models"], queryFn: () => api<{ ids: string[] }>("/api/content-research/models") });
  const form = useForm<SearchForm>();
  const [result, setResult] = useState<DiscoveryResult>();
  const [error, setError] = useState<unknown>();
  const search = form.handleSubmit(async (input) => {
    try {
      const found = await api<DiscoveryResult>("/api/content-research/discover", input);
      setResult(found);
      await client.invalidateQueries({ queryKey: ["research"] });
      setError(undefined);
      showToast("success", found.reused ? "Pencarian sebelumnya dimuat tanpa memakai AI." : `${found.ideas.length} ide disimpan di Bank Ide.`);
    } catch (cause) { setError(cause); }
  });

  return <div className="space-y-5">
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle title="Carikan Ide Produk" note="Masukkan informasi produk agar ide relevan dengan yang Anda jual. Masukan yang sama akan memakai ide yang sudah tersimpan."/>
        <Link className="secondary" to="/research/ideas">Kembali ke Bank Ide</Link>
      </div>
      <form className="grid gap-3" onSubmit={search}>
        <Field label="Nama produk" maxLength={200} required {...form.register("productName", { required: true })}/>
        <label className="field">Deskripsi produk<textarea className="input min-h-28" maxLength={4000} required {...form.register("productDescription", { required: true })}/></label>
        <Field label="Target audiens" maxLength={1000} required {...form.register("targetAudience", { required: true })}/>
        <label className="field">Tujuan konten<select className="input" required {...form.register("contentPlatform", { required: true })}>
          <option value="">Pilih tujuan konten</option>
          {contentPlatformOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>
        <label className="field">Model 9Router<select className="input" required {...form.register("model", { required: true })}>
          <option value="">Pilih model</option>
          {(models.data?.ids || []).map((id) => <option key={id} value={id}>{id}</option>)}
        </select></label>
        <p className="text-sm text-muted">Ide dibuat dari informasi yang Anda berikan, tanpa pencarian web. Hasil disimpan sebagai draf dan dapat diedit sebelum riset dijalankan.</p>
        <Button className="primary w-fit" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Mencari ide…" : "Carikan ide"}</Button>
      </form>
      <ErrorNotice error={error || models.error}/>
    </Card>
    {result && <Card>
      <PageTitle title={result.reused ? "Ide tersimpan" : "Ide ditemukan"} note={result.reused ? "Pencarian ini sudah pernah dilakukan; tidak ada ide baru yang dibuat." : "Ide berikut sudah masuk ke Bank Ide sebagai draf."}/>
      <div className="table-container"><table className="data-table"><thead><tr><th>Judul</th><th>Tujuan konten</th><th>Kategori</th><th>Deskripsi</th><th>Aksi</th></tr></thead><tbody>
        {result.ideas.map((idea) => <tr key={idea.id}><td>{idea.title}</td><td>{contentPlatformLabel(idea.contentPlatform)}</td><td>{idea.category}</td><td>{idea.description}</td><td><Link className="secondary" to={`/research/edit?id=${encodeURIComponent(idea.id)}`}>Edit</Link></td></tr>)}
        {!result.ideas.length && <tr><td colSpan={5}>Ide dari pencarian ini sudah dihapus. Cari lagi untuk membuat ide baru.</td></tr>}
      </tbody></table></div>
    </Card>}
  </div>;
}
