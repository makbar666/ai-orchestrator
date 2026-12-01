import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, MessageSquare, X } from "lucide-react";
import { Button, Card, PageTitle } from "./ui";

export const reviewLabels: Record<string, string> = {
  pending: "Menunggu tinjauan", approved: "Disetujui", rejected: "Ditolak", revision_requested: "Revisi diminta",
};

export function ResultDetail({ title, back, backLabel, metadata, children, actions }: {
  title: string;
  back: string;
  backLabel: string;
  metadata: { label: string; value: ReactNode }[];
  children: ReactNode;
  actions?: ReactNode;
}) {
  return <div className="result-detail">
    <Link className="result-back" to={back}><ArrowLeft size={16} aria-hidden="true"/>{backLabel}</Link>
    <Card>
      <PageTitle title={title}/>
      <dl className="result-meta">{metadata.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
    </Card>
    <Card><div className="result-body">{children}</div></Card>
    {actions && <Card><h3 className="mb-3 font-semibold">Tindakan</h3><div className="result-actions">{actions}</div></Card>}
  </div>;
}

export function ResultSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="result-section"><h3>{title}</h3>{children}</section>;
}

export function ReviewActions({ review, onReview }: {
  review: string;
  onReview: (decision: "approved" | "rejected" | "revision_requested", revisionRequest?: string) => void;
}) {
  if (review !== "pending") return null;
  return <>
    <Button className="primary" onClick={() => onReview("approved")}><Check size={16}/> Setujui</Button>
    <Button className="secondary" onClick={() => onReview("rejected")}><X size={16}/> Tolak</Button>
    <Button className="secondary" onClick={() => {
      const instruction = prompt("Instruksi revisi");
      if (instruction?.trim()) onReview("revision_requested", instruction.trim());
    }}><MessageSquare size={16}/> Minta revisi</Button>
  </>;
}
