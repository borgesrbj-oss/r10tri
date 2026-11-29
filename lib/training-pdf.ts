import { jsPDF } from 'jspdf';
import { buildTxt } from './export-builders';

export function buildTrainingPdf(title: string, workouts: Parameters<typeof buildTxt>[0][], reviewRequired = false) {
  const doc = new jsPDF();
  let y = 18;
  function write(value: string, size: number, bold = false) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const lines: string[] = doc.splitTextToSize(value, 180);
    for (const line of lines) {
      if (y > 280) {
        doc.addPage();
        y = 18;
      }
      doc.text(line, 15, y);
      y += size >= 14 ? 8 : 5;
    }
  }
  write(title, 16, true);
  if (reviewRequired) write('Este plano requer revisão do treinador antes do treino.', 10, true);
  for (const workout of workouts) {
    y += 5;
    write(buildTxt(workout).replace(/\r/g, ''), 10);
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
