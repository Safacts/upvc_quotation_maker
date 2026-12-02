import PdfCustomizerClient from "./PdfCustomizerClient";

export default async function PdfCustomizerPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ quotation_id?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  return <PdfCustomizerClient slug={slug} initialQuotationId={query.quotation_id || ""} />;
}
