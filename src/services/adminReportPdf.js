const PDFDocument = require('pdfkit');

const WINANSI_EXTRAS = new Set([
  0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6,
  0x2030, 0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C,
  0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A,
  0x0153, 0x017E, 0x0178,
]);

function sanitizeHelvetica(value) {
  if (value === undefined || value === null) return '';
  const normalized = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\t/g, ' ');
  let out = '';
  for (const ch of normalized) {
    const code = ch.codePointAt(0);
    if (
      code === 0x0A ||
      (code >= 0x20 && code <= 0x7E) ||
      (code >= 0xA0 && code <= 0xFF && code !== 0xAD) ||
      WINANSI_EXTRAS.has(code)
    ) {
      out += ch;
    } else if (code < 0x20) {
      out += ' ';
    } else {
      out += '?';
    }
  }
  return out;
}

function formatINR(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 'Rs 0';
  const isNegative = num < 0;
  const abs = Math.abs(num);
  const parts = abs.toFixed(abs % 1 === 0 ? 0 : 2).split('.');
  let intPart = parts[0];
  const decPart = parts[1] ? `.${parts[1]}` : '';
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const otherDigits = intPart.slice(0, -3);
    intPart = otherDigits.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + lastThree;
  }
  return `${isNegative ? '-' : ''}Rs ${intPart}${decPart}`;
}

function formatNum(value) {
  const num = Number(value);
  return Number.isFinite(num) ? String(num) : '0';
}

function formatPct(value) {
  const num = Number(value);
  return Number.isFinite(num) ? `${num}%` : '0%';
}

function ensureSpace(doc, neededHeight) {
  const bottomLimit = doc.page.height - doc.page.margins.bottom;
  if (doc.y + neededHeight > bottomLimit) {
    doc.addPage();
  }
}

function drawSectionHeading(doc, title) {
  ensureSpace(doc, 46);
  doc.moveDown(0.5);
  const y = doc.y;
  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.save();
  doc.fillColor('#F0FDF4').rect(left, y, width, 20).fill();
  doc.fillColor('#15803D').font('Helvetica-Bold').fontSize(10).text(sanitizeHelvetica(title), left + 8, y + 5, {
    width: width - 16,
  });
  doc.restore();
  doc.y = y + 24;
}

function drawTable(doc, headers, rows, colWidths) {
  const left = doc.page.margins.left;
  const totalWidth = colWidths.reduce((a, b) => a + b, 0);
  const rowHeight = 19;

  const drawHeaderRow = () => {
    ensureSpace(doc, rowHeight * 2);
    const y = doc.y;
    doc.save();
    doc.fillColor('#14532D').rect(left, y, totalWidth, rowHeight).fill();
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5);
    let x = left;
    headers.forEach((h, i) => {
      doc.text(sanitizeHelvetica(h), x + 6, y + 5, {
        width: colWidths[i] - 12,
        ellipsis: true,
        lineBreak: false,
      });
      x += colWidths[i];
    });
    doc.restore();
    doc.y = y + rowHeight;
  };

  drawHeaderRow();

  rows.forEach((row, idx) => {
    const bottomLimit = doc.page.height - doc.page.margins.bottom;
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      drawHeaderRow();
    }
    const y = doc.y;
    doc.save();
    doc.fillColor(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC').rect(left, y, totalWidth, rowHeight).fill();
    doc.strokeColor('#E2E8F0').lineWidth(0.5).rect(left, y, totalWidth, rowHeight).stroke();
    doc.fillColor('#0F2A1D').font('Helvetica').fontSize(8.5);
    let x = left;
    row.forEach((cell, i) => {
      doc.text(sanitizeHelvetica(cell), x + 6, y + 5, {
        width: colWidths[i] - 12,
        ellipsis: true,
        lineBreak: false,
      });
      x += colWidths[i];
    });
    doc.restore();
    doc.y = y + rowHeight;
  });

  doc.moveDown(0.4);
}

function buildAdminReportPdf(report, branch) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      info: {
        Title: `EasyFin Report (${report?.period?.from || ''} to ${report?.period?.to || ''})`,
        Author: 'EasyFin Admin Portal',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const left = doc.page.margins.left;

    // Header Banner
    const bannerY = doc.y;
    doc.save();
    doc.fillColor('#15803D').rect(left, bannerY, pageWidth, 54).fill();
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(
      'EasyFin - Admin Reports & Statistics',
      left + 14,
      bannerY + 10,
      { width: pageWidth - 28 }
    );
    const periodText = `${report?.period?.from || '-'} to ${report?.period?.to || '-'} (${report?.period?.range || 'custom'})`;
    doc.fillColor('#DCFCE7').font('Helvetica').fontSize(9.5).text(
      sanitizeHelvetica(`Branch: ${branch || '-'}   |   Period: ${periodText}`),
      left + 14,
      bannerY + 32,
      { width: pageWidth - 28 }
    );
    doc.restore();
    doc.y = bannerY + 64;

    const summary = report?.summary || {};
    const performance = report?.performance || {};
    const collection = report?.collection || {};
    const outcomes = report?.outcomes || {};
    const followUps = Array.isArray(report?.followUps) ? report.followUps : [];
    const trend = report?.trend || {};
    const agents = Array.isArray(report?.agents) ? report.agents : [];
    const promised = report?.promised || {};

    // 1. Summary
    drawSectionHeading(doc, '1. Summary');
    drawTable(
      doc,
      ['Metric', 'Value'],
      [
        ['Customers Assigned', formatNum(summary.customersAssigned)],
        ['Customers Visited', formatNum(summary.customersVisited)],
        ['Customers Not Visited', formatNum(summary.customersNotVisited)],
        ['Amount Collected', formatINR(summary.amountCollected)],
        ['Follow-ups Booked', formatNum(report?.followUpsBooked)],
        ['Visit Rate', formatPct(performance.visitPercentage)],
      ],
      [pageWidth * 0.6, pageWidth * 0.4]
    );

    // 2. Collection Breakdown
    drawSectionHeading(doc, '2. Collection Breakdown');
    drawTable(
      doc,
      ['Metric', 'Value'],
      [
        ['Total Due', formatINR(collection.totalDue)],
        ['Amount Collected', formatINR(collection.amountCollected)],
        ['Still Pending', formatINR(collection.pendingAmount)],
        ['Collection Rate', formatPct(collection.collectionRate)],
        ['Met Visits', formatNum(collection.metVisits)],
        ['Average Per Visit', formatINR(collection.avgPerVisit)],
      ],
      [pageWidth * 0.6, pageWidth * 0.4]
    );

    // 3. Visit Outcomes
    drawSectionHeading(doc, '3. Visit Outcomes');
    const outcomeRows = [
      ['Met - Fully Paid', formatNum(outcomes.fullyPaid)],
      ['Met - Partially Paid', formatNum(outcomes.partiallyPaid)],
      ['Met - Money Not Paid', formatNum(outcomes.moneyNotPaid)],
      ['Customer Not Met', formatNum(outcomes.notMet)],
      ['Not Visited Yet', formatNum(outcomes.notVisitedYet)],
    ];
    if (Number(outcomes.olderForm) > 0) {
      outcomeRows.splice(3, 0, ['Met - Older Form', formatNum(outcomes.olderForm)]);
    }
    drawTable(doc, ['Outcome', 'Customers'], outcomeRows, [pageWidth * 0.6, pageWidth * 0.4]);

    // 4. Weekly Follow-ups
    drawSectionHeading(doc, '4. Weekly Follow-up Overview');
    drawTable(
      doc,
      ['Week', 'Customers Booked'],
      followUps.map((f) => [`Week ${f.week}`, formatNum(f.customers)]),
      [pageWidth * 0.6, pageWidth * 0.4]
    );

    // 5. Collections Trend
    drawSectionHeading(
      doc,
      `5. Collections Trend (${trend.granularity === 'week' ? 'Weekly' : 'Daily'}) - Total: ${formatINR(trend.total)}`
    );
    const trendPoints = Array.isArray(trend.points) ? trend.points : [];
    if (trendPoints.length === 0) {
      drawTable(doc, ['Date', 'Amount Collected'], [['No data points', 'Rs 0']], [pageWidth * 0.6, pageWidth * 0.4]);
    } else {
      drawTable(
        doc,
        ['Date', 'Amount Collected'],
        trendPoints.map((pt) => [pt.date, formatINR(pt.amount)]),
        [pageWidth * 0.6, pageWidth * 0.4]
      );
    }

    // 6. Top Agents
    drawSectionHeading(doc, '6. Top Agents');
    if (agents.length === 0) {
      drawTable(
        doc,
        ['Name', 'Employee ID', 'Visited / Assigned', 'Visit Rate', 'Collected'],
        [['No agent assignments in period', '-', '0 / 0', '0%', 'Rs 0']],
        [pageWidth * 0.28, pageWidth * 0.18, pageWidth * 0.2, pageWidth * 0.14, pageWidth * 0.2]
      );
    } else {
      drawTable(
        doc,
        ['Name', 'Employee ID', 'Visited / Assigned', 'Visit Rate', 'Collected'],
        agents.map((a) => [
          a.name || '-',
          a.employeeId || '-',
          `${formatNum(a.visited)} / ${formatNum(a.assigned)}`,
          formatPct(a.visitRate),
          formatINR(a.amountCollected),
        ]),
        [pageWidth * 0.28, pageWidth * 0.18, pageWidth * 0.2, pageWidth * 0.14, pageWidth * 0.2]
      );
    }

    // 7. Promised Payments
    drawSectionHeading(doc, '7. Promised Payments');
    drawTable(
      doc,
      ['Metric', 'Amount', 'Customers'],
      [
        ['Total Promised (Today or Later)', formatINR(promised.totalAmount), formatNum(promised.totalCustomers)],
        ['Promised This Week', formatINR(promised.thisWeekAmount), formatNum(promised.thisWeekCustomers)],
      ],
      [pageWidth * 0.5, pageWidth * 0.28, pageWidth * 0.22]
    );

    doc.end();
  });
}

module.exports = {
  buildAdminReportPdf,
};
