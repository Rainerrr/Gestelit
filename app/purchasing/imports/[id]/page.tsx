import { ImportFileEditor } from "../_components/import-file-editor";

/** One import file (admin spec §5.14): `new` opens an empty file. */
export default async function ImportFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ImportFileEditor key={id} id={id} />;
}
