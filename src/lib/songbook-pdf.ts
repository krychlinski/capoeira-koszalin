// Śpiewnik w PDF, składany w przeglądarce z danych, które strona dostaje przy budowaniu.
// Biblioteki i fonty ładują się dopiero po kliknięciu „Pobierz PDF” — strony nie spowalniają.
// Fonty w TTF, bo jsPDF nie czyta woff2; bez nich nie byłoby polskich i portugalskich znaków.
import barlowRegular from '../assets/fonts/barlow-regular.ttf?url';
import barlowItalic from '../assets/fonts/barlow-italic.ttf?url';
import barlowSemibold from '../assets/fonts/barlow-semibold.ttf?url';
import oswaldMedium from '../assets/fonts/oswald-medium.ttf?url';

export type SongRow =
  | { kind: 'line'; pt: string; ph?: string; pl?: string; chorus: boolean }
  | { kind: 'block'; pt: string[]; ph: string[]; pl: string[] }
  | { kind: 'echo'; text: string };

export interface SongVerse {
  label?: string;
  repeat?: string;
  rows: SongRow[];
}

export interface SongForPdf {
  id: string;
  title: string;
  /** Pełny adres nagrania — względny nic nie znaczy poza stroną. */
  audio?: string;
  verses: SongVerse[];
}

export interface SongbookMeta {
  siteName: string;
  /** Adres śpiewnika bez https://, do nagłówka pierwszej strony. */
  pageAddress: string;
}

const FONTS = [
  { url: barlowRegular, file: 'barlow-regular.ttf', family: 'Barlow', style: 'normal' },
  { url: barlowItalic, file: 'barlow-italic.ttf', family: 'Barlow', style: 'italic' },
  { url: barlowSemibold, file: 'barlow-semibold.ttf', family: 'Barlow', style: 'bold' },
  { url: oswaldMedium, file: 'oswald-medium.ttf', family: 'Oswald', style: 'normal' },
] as const;

// Kolory z wersji jasnej strony: zieleń z logo, przygaszona do czytelności na białym.
const INK = '#111111';
const GREY = '#666666';
const GREEN = '#2f6b18';
const GREEN_DARK = '#005c2d';
const RULE = '#cccccc';

const PAGE = { width: 210, height: 297, margin: 14 };
const CHORUS_INDENT = 13; // mm wcięcia w pierwszej kolumnie, w nim etykieta „Chór”

let fontCache: Promise<string[]> | undefined;

const toBase64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const loadFonts = () =>
  (fontCache ??= Promise.all(
    FONTS.map(async (f) => {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`Nie udało się pobrać fontu ${f.file}`);
      return toBase64(await res.arrayBuffer());
    })
  ).catch((err) => {
    fontCache = undefined; // następna próba pobierze od nowa
    throw err;
  }));

export async function downloadSongbook(songs: SongForPdf[], meta: SongbookMeta) {
  const [{ jsPDF }, { autoTable }, fonts] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadFonts(),
  ]);
  type Doc = InstanceType<typeof jsPDF>;

  const newDoc = (height = PAGE.height) => {
    const doc = new jsPDF({ unit: 'mm', format: [PAGE.width, height], compress: true });
    FONTS.forEach((f, i) => {
      doc.addFileToVFS(f.file, fonts[i]);
      doc.addFont(f.file, f.family, f.style);
    });
    return doc;
  };

  const contentWidth = PAGE.width - 2 * PAGE.margin;
  const bottom = PAGE.height - PAGE.margin;

  // Rysuje tytuł, link do nagrania i tabelę od wysokości y; zwraca, gdzie skończył.
  const drawSong = (doc: Doc, song: SongForPdf, startY: number) => {
    let y = startY;
    doc.setFont('Oswald', 'normal');
    doc.setFontSize(15);
    doc.setTextColor(INK);
    const titleLines: string[] = doc.splitTextToSize(song.title.toLocaleUpperCase('pt-BR'), contentWidth);
    y += 5.5;
    doc.text(titleLines, PAGE.margin, y);
    y += (titleLines.length - 1) * 6.5;

    if (song.audio) {
      y += 5;
      doc.setFont('Barlow', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(GREY);
      const label = 'Nagranie: ';
      doc.text(label, PAGE.margin, y);
      doc.setTextColor(GREEN_DARK);
      doc.textWithLink(song.audio, PAGE.margin + doc.getTextWidth(label), y, { url: song.audio });
    }
    y += 2.5;

    type Cell = { content: string; colSpan?: number; styles?: Record<string, unknown> };
    const body: Cell[][] = [];
    const chorusRows = new Set<number>(); // wiersze, w których pierwsza kolumna dostaje „Chór”

    song.verses.forEach((verse, v) => {
      // Kreska nad każdą zwrotką poza pierwszą — oddziela je jak na stronie.
      const top = v > 0 ? { lineWidth: { top: 0.2 }, lineColor: RULE } : {};
      let first = true;
      const firstStyles = () => {
        const s = first ? top : {};
        first = false;
        return s;
      };

      if (verse.label || verse.repeat) {
        const text = [verse.label?.toLocaleUpperCase('pl'), verse.repeat].filter(Boolean).join('   ');
        body.push([
          {
            content: text,
            colSpan: 3,
            styles: {
              font: 'Oswald',
              fontStyle: 'normal',
              fontSize: 8,
              textColor: GREEN,
              cellPadding: { top: 2.5, bottom: 0.6, left: 2.5, right: 2.5 },
              ...firstStyles(),
            },
          },
        ]);
      }

      for (const row of verse.rows) {
        if (row.kind === 'line') {
          if (row.chorus) chorusRows.add(body.length);
          const rowTop = firstStyles();
          body.push([
            {
              content: row.pt,
              styles: {
                ...rowTop,
                ...(row.chorus
                  ? { fontStyle: 'italic', cellPadding: { top: 1.2, bottom: 1.2, left: CHORUS_INDENT, right: 2.5 } }
                  : {}),
              },
            },
            { content: row.ph ?? '', styles: rowTop },
            { content: row.pl ?? '', styles: rowTop },
          ]);
        } else if (row.kind === 'block') {
          const rowTop = firstStyles();
          body.push([
            { content: row.pt.join('\n'), styles: rowTop },
            { content: row.ph.join('\n'), styles: rowTop },
            { content: row.pl.join('\n'), styles: rowTop },
          ]);
        } else {
          chorusRows.add(body.length);
          body.push([
            {
              content: row.text,
              colSpan: 3,
              styles: {
                fontStyle: 'italic',
                textColor: INK,
                cellPadding: { top: 1.2, bottom: 1.2, left: CHORUS_INDENT, right: 2.5 },
                ...firstStyles(),
              },
            },
          ]);
        }
      }
    });

    autoTable(doc, {
      startY: y,
      margin: { left: PAGE.margin, right: PAGE.margin, top: PAGE.margin, bottom: PAGE.margin },
      head: [['SŁOWA', 'WYMOWA', 'TŁUMACZENIE']],
      body,
      theme: 'plain',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: {
        font: 'Barlow',
        fontSize: 10,
        cellPadding: { top: 1.2, bottom: 1.2, left: 2.5, right: 2.5 },
        valign: 'top',
        overflow: 'linebreak',
        lineColor: RULE,
        lineWidth: 0,
      },
      headStyles: {
        font: 'Oswald',
        fontStyle: 'normal',
        fontSize: 8,
        textColor: GREY,
        lineWidth: { bottom: 0.3 },
        lineColor: '#999999',
        cellPadding: { top: 1.5, bottom: 1.5, left: 2.5, right: 2.5 },
      },
      // Stałe szerokości — kolumny wypadają w tym samym miejscu w każdej pieśni.
      columnStyles: {
        0: { fontStyle: 'bold', textColor: INK, cellWidth: contentWidth * 0.36 },
        1: { fontStyle: 'normal', textColor: GREEN, cellWidth: contentWidth * 0.3 },
        2: { fontStyle: 'italic', textColor: '#333333', cellWidth: contentWidth * 0.34 },
      },
      didDrawCell: (data) => {
        if (data.section !== 'body' || data.column.index !== 0 || !chorusRows.has(data.row.index)) return;
        doc.setFont('Oswald', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor('#888888');
        doc.text('CHÓR', data.cell.x + 2.5, data.cell.y + 1.2 + 3.1);
      },
    });

    return (doc as Doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  };

  const doc = newDoc();
  doc.setProperties({ title: `Śpiewnik — ${meta.siteName}`, author: meta.siteName });

  // Nagłówek tylko na pierwszej stronie.
  let y = PAGE.margin;
  doc.setFont('Barlow', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(GREY);
  doc.text(`${meta.siteName} · ${meta.pageAddress}`, PAGE.margin, y + 3);
  doc.setFont('Oswald', 'normal');
  doc.setFontSize(24);
  doc.setTextColor(INK);
  doc.text('ŚPIEWNIK', PAGE.margin, y + 13);
  doc.setDrawColor(GREEN_DARK);
  doc.setLineWidth(0.6);
  doc.line(PAGE.margin, y + 17, PAGE.width - PAGE.margin, y + 17);
  y += 24;

  // Pieśń w całości na jednej stronie, jeśli się mieści. Wysokość mierzymy na próbnym,
  // bardzo długim dokumencie — dopiero potem wiadomo, czy zmieści się pod poprzednią.
  const measure = newDoc(5000);
  const usable = bottom - PAGE.margin;
  songs.forEach((song, i) => {
    const height = drawSong(measure, song, 0);
    // Za długa na stronę zaczyna się tam, gdzie wypadnie — byle nie sam tytuł na dole.
    const fits = y + height <= bottom;
    if (i > 0 && ((!fits && height <= usable) || y + 30 > bottom)) {
      doc.addPage();
      y = PAGE.margin;
    }
    y = drawSong(doc, song, y) + 9;
  });

  // Numer strony na samym dole, pośrodku: „1 / 3”.
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('Barlow', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(GREY);
    doc.text(`${i} / ${pages}`, PAGE.width / 2, PAGE.height - 7, { align: 'center' });
  }

  doc.save('spiewnik-capoeira-koszalin.pdf');
}
