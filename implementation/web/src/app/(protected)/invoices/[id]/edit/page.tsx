import { DocumentEditorPage } from "@/components/features/documents-editor/document-editor-page";

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DocumentEditorPage kind="invoice" documentId={Number(id)} />;
}
