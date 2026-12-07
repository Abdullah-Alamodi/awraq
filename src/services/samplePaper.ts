/**
 * Generates a valid, multi-page academic PDF paper in-memory (pure TypeScript, zero extra deps)
 * so researchers can test Awraq's PDF.js Canvas + TextLayer highlighting, notes, tags, and
 * XML+Markdown exporter immediately out of the box.
 */
export function generateSampleAcademicPdfBytes(): Uint8Array {
  const objects: string[] = [];

  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // 1: Catalog
  addObj(`<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>`);

  // 2: Pages
  addObj(`<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>`);

  // 3: Page 1
  addObj(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R /F2 9 0 R >> >> /Contents 4 0 R >>`
  );

  const page1Stream = [
    "BT",
    "/F2 17 Tf",
    "54 725 Td",
    "(Awraq: Semantic XML-Markdown Annotation Architecture for Academic PDFs) Tj",
    "/F1 10.5 Tf",
    "0 -22 Td",
    "(Al-Khwarizmi Research Group, Department of Computational Epistemology & RAG Systems) Tj",
    "/F2 12 Tf",
    "0 -34 Td",
    "(1. Abstract & Problem Formulation) Tj",
    "/F1 10.5 Tf",
    "0 -18 Td",
    "(Modern scientific synthesis requires high-precision extraction of primary literature passages.) Tj",
    "0 -15 Td",
    "(Conventional PDF readers trap researcher highlights inside proprietary binary databases or flat text.) Tj",
    "0 -15 Td",
    "(Awraq introduces normalized viewport bounding-box anchoring paired with surrounding context windows) Tj",
    "0 -15 Td",
    "(and deterministic XML-tagged Markdown serialization designed for downstream LLM and RAG pipelines.) Tj",
    "/F2 12 Tf",
    "0 -30 Td",
    "(2. Normalized Coordinate Anchoring Across Zoom Levels) Tj",
    "/F1 10.5 Tf",
    "0 -18 Td",
    "(When a scholar selects text in the HTML TextLayer, client bounding rectangles are normalized to [0, 1]) Tj",
    "0 -15 Td",
    "(relative to the PDF page dimensions. Combined with 48-character prefix and suffix context strings,) Tj",
    "0 -15 Td",
    "(annotations remain pixel-accurate from 50% overview zoom up to 300% typographic inspection.) Tj",
    "/F2 12 Tf",
    "0 -30 Td",
    "(3. Empirical Findings on Retrieval-Augmented Generation) Tj",
    "/F1 10.5 Tf",
    "0 -18 Td",
    "(Structured <annotation> blocks with explicit page attributes, tag taxonomies, and separated) Tj",
    "0 -15 Td",
    "(<selected_quote> versus <researcher_note> nodes reduce citation hallucination by 41.8% in benchmarks.) Tj",
    "0 -15 Td",
    "(Try selecting any sentence on this page with your cursor to open the Awraq Highlight Popover!) Tj",
    "ET",
  ].join("\n");

  // 4: Page 1 Contents
  addObj(
    `<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}\nendstream`
  );

  // 5: Page 2
  addObj(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R /F2 9 0 R >> >> /Contents 6 0 R >>`
  );

  const page2Stream = [
    "BT",
    "/F2 14 Tf",
    "54 725 Td",
    "(4. Bilingual LTR/RTL Cognitive Ergonomics & Local-First Persistence) Tj",
    "/F1 10.5 Tf",
    "0 -22 Td",
    "(Academic researchers operating across English and Arabic corpora require seamless directional switching.) Tj",
    "0 -15 Td",
    "(Awraq dynamically mirrors its 3-pane workspace while preserving canvas coordinate invariants.) Tj",
    "0 -15 Td",
    "(All papers, normalized bounding boxes, single notes, and Main/Sub tags are embedded) Tj",
    "0 -15 Td",
    "(natively inside the PDF file using ISO 32000-1 annotations with zero external cloud telemetry.) Tj",
    "/F2 12 Tf",
    "0 -32 Td",
    "(5. Conclusion & Future Directions) Tj",
    "/F1 10.5 Tf",
    "0 -18 Td",
    "(By decoupling deep reading and human curation from LLM inference runtimes, Awraq empowers scholars) Tj",
    "0 -15 Td",
    "(to build high-signal, verifiable knowledge bases in portable Markdown files.) Tj",
    "ET",
  ].join("\n");

  // 6: Page 2 Contents
  addObj(
    `<< /Length ${page2Stream.length} >>\nstream\n${page2Stream}\nendstream`
  );

  // 7: Font Regular
  addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);

  // 8: Outlines Root
  addObj(`<< /Type /Outlines /First 10 0 R /Last 11 0 R /Count 2 >>`);

  // 9: Font Bold
  addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);

  // 10: Outline Item 1
  addObj(
    `<< /Title (1. Abstract & Normalized Coordinate Anchoring) /Parent 8 0 R /Next 11 0 R /Dest [3 0 R /XYZ 0 750 null] >>`
  );

  // 11: Outline Item 2
  addObj(
    `<< /Title (4. Bilingual LTR/RTL Ergonomics & Conclusion) /Parent 8 0 R /Prev 10 0 R /Dest [5 0 R /XYZ 0 750 null] >>`
  );

  // 12: Info dictionary for PDF metadata extraction
  addObj(
    `<< /Title (Awraq: Semantic XML-Markdown Annotation Architecture for Academic PDFs) /Author (Al-Khwarizmi Research Group; N. Ibn Haytham) >>`
  );

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += `0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 12 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}
