import { DocumentEditorPage } from "@/components/features/documents-editor/document-editor-page";

export default async function EditQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DocumentEditorPage kind="estimate" documentId={Number(id)} />;
}
