/**
 * Extrai o texto de um PDF de fatura, linha por linha, no navegador.
 * O pdf.js só é baixado quando alguém importa um PDF (import dinâmico).
 */

export class PdfPasswordError extends Error {
  /** true quando a senha digitada estava errada (não só faltando) */
  wrong: boolean;
  constructor(wrong: boolean) {
    super(wrong ? "Senha do PDF incorreta." : "Esse PDF tem senha.");
    this.wrong = wrong;
  }
}

interface TextItemLike {
  str: string;
  transform: number[];
}

export async function extractPdfText(file: File, password?: string): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, password: password || undefined });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = (err as { name?: string }).name;
    const code = (err as { code?: number }).code;
    void task.destroy();
    if (name === "PasswordException") {
      // code 1 = precisa de senha, 2 = senha errada
      throw new PdfPasswordError(code === 2);
    }
    throw err;
  }

  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    // Agrupa pedaços pela altura (y) e ordena da esquerda pra direita.
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const raw of content.items as unknown[]) {
      const item = raw as TextItemLike;
      if (typeof item.str !== "string" || !Array.isArray(item.transform)) continue;
      const s = item.str;
      if (!s.trim()) continue;
      const x = item.transform[4] ?? 0;
      const y = Math.round((item.transform[5] ?? 0) / 2) * 2; // tolera 1–2px de diferença
      const row = rows.get(y);
      if (row) row.push({ x, s });
      else rows.set(y, [{ x, s }]);
    }
    const ys = [...rows.keys()].sort((a, b) => b - a);
    for (const y of ys) {
      const parts = (rows.get(y) ?? []).sort((a, b) => a.x - b.x).map((r) => r.s.trim());
      lines.push(parts.join("  "));
    }
  }
  await task.destroy();
  return lines.join("\n");
}
