const PDFDocument = require('pdfkit');

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const WINANSI_EXTRAS = new Set([
  0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6,
  0x2030, 0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C,
  0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A,
  0x0153, 0x017E, 0x0178,
]);

/**
 * Replace any character built-in Helvetica (WinAnsi) cannot render with "?".
 */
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
      // Strip non-printable control characters other than newline
      out += ' ';
    } else {
      out += '?';
    }
  }
  return out;
}

function toValidDate(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getISTParts(dateInput) {
  const d = toValidDate(dateInput) || new Date();
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const parts = {};
  for (const p of fmt.formatToParts(d)) {
    parts[p.type] = p.value;
  }
  const day = parts.day;
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts.month, 10) - 1));
  const year = parts.year;
  const dayNum = parseInt(day, 10);
  const dayPeriod = (parts.dayPeriod || '').toUpperCase();
  return {
    yyyymmdd: `${year}${parts.month}${day}`,
    dateText: `${dayNum} ${MONTH_SHORT[monthIdx]} ${year}`,
    dateTimeText: `${dayNum} ${MONTH_SHORT[monthIdx]} ${year}, ${parts.hour}:${parts.minute} ${dayPeriod} IST`,
  };
}

function formatShortDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '-';
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return '-';
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return '-';
  }
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

function formatRs(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 'Rs 0';
  const hasDecimals = Math.abs(num - Math.round(num)) > 1e-6;
  const fixed = hasDecimals ? num.toFixed(2) : String(Math.round(num));
  const [intPart, decPart] = fixed.split('.');

  let grouped = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }
  return decPart ? `Rs ${grouped}.${decPart}` : `Rs ${grouped}`;
}

function formatMode(session) {
  const raw = String(session?.vehicleType || session?.transportMode || '').trim().toUpperCase();
  if (!raw) return '-';
  if (raw === 'WALK') return 'Walk';
  if (raw === 'BIKE' || raw === 'MOTORCYCLE' || raw === 'TWO_WHEELER') return 'Bike';
  if (raw === 'CAR' || raw === 'FOUR_WHEELER') return 'Car';
  if (raw === 'OTHER') return 'Other';
  return sanitizeHelvetica(raw.charAt(0) + raw.slice(1).toLowerCase());
}

function formatOutcome(session) {
  if (session?.customerMet === true || session?.customerMet === 'true') {
    return 'Visited the customer';
  }
  if (session?.customerMet === false || session?.customerMet === 'false') {
    return 'Not visited the customer';
  }
  if (['CUSTOMER_CONTACTED', 'PAYMENT_COLLECTED', 'PAYMENT_PROMISED'].includes(session?.outcome)) {
    return 'Visited the customer';
  }
  return 'Not visited the customer';
}

function formatCustomer(session) {
  if (Array.isArray(session?.customerNames) && session.customerNames.length > 0) {
    const cleaned = session.customerNames
      .map((n) => sanitizeHelvetica(n).trim())
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned.join(', ');
  }
  const single = sanitizeHelvetica(session?.customerName).trim();
  return single || '-';
}

function formatAgent(agent) {
  const name = sanitizeHelvetica(agent?.name).trim();
  const phone = sanitizeHelvetica(agent?.phone).trim();
  if (name && phone) return `${name} (${phone})`;
  return name || phone || '-';
}

/**
 * Derive Form ID and filename components consistently from a RecoverySession.
 */
function getFormMeta(session) {
  const rf = session?.recoveryForm || {};
  const submittedSource = rf.submittedAt || session?.endTime || session?.createdAt || session?.startTime || new Date();
  const istSubmitted = getISTParts(submittedSource);
  const rawId = sanitizeHelvetica(session?.sessionId || session?._id || '').replace(/\s+/g, '');
  const last4 = (rawId.slice(-4) || '0000').padStart(4, '0');
  return {
    dateStamp: istSubmitted.yyyymmdd,
    last4,
    formId: `RF-${istSubmitted.yyyymmdd}-${last4}`,
    submittedText: istSubmitted.dateTimeText,
  };
}

/**
 * Word-wrap sanitized text into explicit lines fitting within maxWidth at the current font/size.
 */
function wrapTextToLines(doc, text, maxWidth) {
  const paragraphs = text.split('\n');
  const lines = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let currentLine = '';

    for (const token of words) {
      if (!token) continue;
      const candidate = currentLine + token;
      if (doc.widthOfString(candidate) <= maxWidth) {
        currentLine = candidate;
      } else if (!currentLine.trim()) {
        // Single long token wider than maxWidth: break character by character
        let chunk = '';
        for (const ch of token) {
          if (doc.widthOfString(chunk + ch) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        currentLine = chunk;
      } else {
        lines.push(currentLine.trimEnd());
        currentLine = token.trimStart();
        if (doc.widthOfString(currentLine) > maxWidth) {
          let chunk = '';
          for (const ch of currentLine) {
            if (doc.widthOfString(chunk + ch) <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          currentLine = chunk;
        }
      }
    }
    lines.push(currentLine.trimEnd());
  }

  return lines;
}

const { getVisitStats } = require('./customerVisitStats');

/**
 * Resolve timesAssigned and timesMet for a RecoverySession without writing to DB.
 * Uses saved recoveryForm values when present; otherwise derives them as the app does.
 */
async function resolveVisitCountsForPdf(session, models) {
  const rf = session?.recoveryForm || {};
  const hasSavedAssigned = rf.timesAssigned !== undefined && rf.timesAssigned !== null;
  const hasSavedMet = rf.timesMet !== undefined && rf.timesMet !== null;

  if (hasSavedAssigned && hasSavedMet) {
    return {
      timesAssigned: rf.timesAssigned,
      timesMet: rf.timesMet,
    };
  }

  let derivedAssigned = null;
  let derivedMet = null;

  if (models) {
    const { AdminTaskAssignment } = models;
    let loanRef = session?.adminLoanRef || null;

    if (!loanRef && session?.adminAssignmentId && AdminTaskAssignment) {
      const asg = await AdminTaskAssignment.findById(session.adminAssignmentId)
        .select('loanRef')
        .lean();
      if (asg && asg.loanRef) {
        loanRef = asg.loanRef;
      }
    }

    if (loanRef && AdminTaskAssignment) {
      const assignments = await AdminTaskAssignment.find({ loanRef })
        .select('metSessionIds')
        .lean();
      derivedAssigned = assignments.length;
      derivedMet = assignments.reduce(
        (sum, a) => sum + (Array.isArray(a.metSessionIds) ? a.metSessionIds.length : 0),
        0
      );
    } else {
      const customerId = session?.customerRefId || session?.customerId;
      if (customerId) {
        const stats = await getVisitStats(models, customerId);
        derivedAssigned = stats.timesAssigned;
        derivedMet = stats.timesMet;
      }
    }
  }

  return {
    timesAssigned: hasSavedAssigned ? rf.timesAssigned : derivedAssigned,
    timesMet: hasSavedMet ? rf.timesMet : derivedMet,
  };
}

/**
 * Builds an A4 portrait PDF Buffer for a submitted recovery form.
 */
async function buildFormPdf(session, agent, branchName, options = {}) {
  if (!session || !session.recoveryForm || typeof session.recoveryForm !== 'object' || Object.keys(session.recoveryForm).length === 0) {
    throw new Error('Recovery form data is missing for this session.');
  }

  const rf = session.recoveryForm;
  const isNewForm =
    rf.paymentStatus === 'FULLY_PAID' ||
    rf.paymentStatus === 'PARTIALLY_PAID' ||
    rf.paymentStatus === 'NOT_PAID';
  const formatPaymentStatusPdf = (status) => {
    if (status === 'FULLY_PAID') return 'Fully Paid';
    if (status === 'PARTIALLY_PAID') return 'Partially Paid';
    if (status === 'NOT_PAID') return 'Not Paid';
    return '';
  };
  const resolvedTimesAssigned =
    rf.timesAssigned !== undefined && rf.timesAssigned !== null
      ? rf.timesAssigned
      : options && options.timesAssigned !== undefined && options.timesAssigned !== null
        ? options.timesAssigned
        : null;
  const resolvedTimesMet =
    rf.timesMet !== undefined && rf.timesMet !== null
      ? rf.timesMet
      : options && options.timesMet !== undefined && options.timesMet !== null
        ? options.timesMet
        : null;
  const meta = getFormMeta(session);
  const recoveryDate = getISTParts(session.endTime || session.startTime || rf.submittedAt).dateText;
  const branchText = sanitizeHelvetica(branchName || agent?.assignedArea || '').trim() || '-';
  const agentText = formatAgent(agent);
  const customerText = formatCustomer(session);
  const modeText = formatMode(session);
  const outcomeText = formatOutcome(session);
  const rawRemarksForPdf =
    isNewForm &&
      typeof rf.customerConversationRemarks === 'string' &&
      rf.customerConversationRemarks.trim()
      ? rf.customerConversationRemarks
      : session.visitRemarks;
  const remarksText = sanitizeHelvetica(rawRemarksForPdf).trim();

  const COLORS = {
    blue: '#1D4ED8',
    blueLine: '#2563EB',
    dark: '#0F172A',
    muted: '#475569',
    label: '#64748B',
    border: '#CBD5E1',
    bgSoft: '#F8FAFC',
    bgHeader: '#EFF6FF',
    white: '#FFFFFF',
  };

  const PAGE_MARGIN = 45;
  const FOOTER_RESERVE = 42;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
      margin: PAGE_MARGIN,
      bufferPages: true,
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const contentWidth = doc.page.width - PAGE_MARGIN * 2;
    const maxContentY = doc.page.height - PAGE_MARGIN - FOOTER_RESERVE;

    function drawPageHeader() {
      const topY = PAGE_MARGIN;
      const leftWidth = contentWidth * 0.52;
      const rightX = PAGE_MARGIN + leftWidth;
      const rightWidth = contentWidth - leftWidth;

      doc.font('Helvetica-Bold').fontSize(17).fillColor(COLORS.blue)
        .text('EasyFin Recovery', PAGE_MARGIN, topY, { width: leftWidth, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.dark)
        .text('Recovery Form', PAGE_MARGIN, topY + 21, { width: leftWidth, lineBreak: false });

      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.dark)
        .text(`Form ID: ${meta.formId}`, rightX, topY + 2, {
          width: rightWidth,
          align: 'right',
          lineBreak: false,
        });
      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted)
        .text(`Submitted: ${meta.submittedText}`, rightX, topY + 17, {
          width: rightWidth,
          align: 'right',
          lineBreak: false,
        });

      const lineY = topY + 43;
      doc.save()
        .moveTo(PAGE_MARGIN, lineY)
        .lineTo(PAGE_MARGIN + contentWidth, lineY)
        .lineWidth(1.5)
        .strokeColor(COLORS.blueLine)
        .stroke()
        .restore();

      return lineY + 16;
    }

    let y = drawPageHeader();

    // ── Two-column details grid ──────────────────────────────────────────────
    const details = [
      [
        { label: 'Branch', value: branchText },
        { label: 'Agent', value: agentText },
      ],
      [
        { label: 'Customer', value: customerText },
        { label: 'Recovery date', value: recoveryDate },
      ],
      [
        { label: 'Mode', value: modeText },
        { label: 'Outcome', value: outcomeText },
      ],
    ];

    const colGap = 14;
    const colWidth = (contentWidth - colGap) / 2;
    const cellPadX = 10;
    const cellPadY = 7;

    for (const rowPair of details) {
      const heights = rowPair.map((item) => {
        doc.font('Helvetica-Bold').fontSize(10);
        const valH = doc.heightOfString(item.value, { width: colWidth - cellPadX * 2 });
        return Math.max(36, 12 + valH + cellPadY * 2);
      });
      const rowH = Math.max(...heights);

      if (y + rowH > maxContentY) {
        doc.addPage();
        y = drawPageHeader();
      }

      rowPair.forEach((item, idx) => {
        const cellX = PAGE_MARGIN + idx * (colWidth + colGap);
        doc.save()
          .roundedRect(cellX, y, colWidth, rowH, 4)
          .fillAndStroke(COLORS.bgSoft, COLORS.border)
          .restore();

        doc.font('Helvetica-Bold').fontSize(8).fillColor(COLORS.label)
          .text(item.label.toUpperCase(), cellX + cellPadX, y + cellPadY, {
            width: colWidth - cellPadX * 2,
            lineBreak: false,
          });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.dark)
          .text(item.value, cellX + cellPadX, y + cellPadY + 12, {
            width: colWidth - cellPadX * 2,
          });
      });

      y += rowH + 8;
    }

    y += 10;

    // ── Responses bordered table ─────────────────────────────────────────────
    let responseRows;
    if (isNewForm) {
      responseRows = [['Payment status', formatPaymentStatusPdf(rf.paymentStatus)]];
      if (
        (rf.paymentStatus === 'FULLY_PAID' || rf.paymentStatus === 'PARTIALLY_PAID') &&
        rf.amountPaid !== undefined &&
        rf.amountPaid !== null
      ) {
        responseRows.push(['Amount paid', formatRs(rf.amountPaid)]);
      }
      if (rf.paymentStatus === 'PARTIALLY_PAID') {
        const promDate = formatShortDateKey(rf.promisedPaymentDate);
        if (promDate && promDate !== '-') {
          responseRows.push(['Promised payment date', promDate]);
        }
        if (rf.promisedAmount !== undefined && rf.promisedAmount !== null) {
          responseRows.push(['Promised amount', formatRs(rf.promisedAmount)]);
        }
      }
      if (rf.paymentStatus === 'NOT_PAID' && typeof rf.followUpMentioned === 'boolean') {
        responseRows.push(['Follow-up mentioned', rf.followUpMentioned ? 'Yes' : 'No']);
        if (rf.followUpMentioned === true) {
          const fupDate = formatShortDateKey(rf.followUpDate);
          if (fupDate && fupDate !== '-') {
            responseRows.push(['Follow-up date', fupDate]);
          }
        }
      }
      if (resolvedTimesAssigned != null) {
        responseRows.push(['Number of times assigned', String(resolvedTimesAssigned)]);
      }
      if (resolvedTimesMet != null) {
        responseRows.push(['Number of times customer met', String(resolvedTimesMet)]);
      }
    } else {
      responseRows = [
        ['Number of times assigned', resolvedTimesAssigned != null ? String(resolvedTimesAssigned) : '-'],
        ['Number of times customer met', resolvedTimesMet != null ? String(resolvedTimesMet) : '-'],
        ['1. Number of visits for the customer', rf.visitsCount != null ? String(rf.visitsCount) : '0'],
        ['1a. Number of visits when the customer was met', rf.visitsMetCount != null ? String(rf.visitsMetCount) : '0'],
        ['2. Amount collected', formatRs(rf.amountCollected)],
        ['3. Next day to visit', formatShortDateKey(rf.nextVisitDate)],
        ['4. Amount the customer promised to pay', formatRs(rf.promisedAmount)],
        ['5. Address not found', rf.addressNotFound ? 'Yes' : 'No'],
      ];
    }

    const labelColW = contentWidth * 0.66;
    const valueColW = contentWidth - labelColW;
    const tablePadX = 10;
    const tablePadY = 8;

    if (y + 26 > maxContentY) {
      doc.addPage();
      y = drawPageHeader();
    }

    doc.font('Helvetica-Bold').fontSize(11.5).fillColor(COLORS.dark)
      .text('Responses', PAGE_MARGIN, y, { lineBreak: false });
    y += 18;

    responseRows.forEach(([question, answer], idx) => {
      doc.font('Helvetica').fontSize(10);
      const qH = doc.heightOfString(question, { width: labelColW - tablePadX * 2 });
      doc.font('Helvetica-Bold').fontSize(10);
      const aH = doc.heightOfString(answer, { width: valueColW - tablePadX * 2 });
      const rH = Math.max(28, Math.max(qH, aH) + tablePadY * 2);

      if (y + rH > maxContentY) {
        doc.addPage();
        y = drawPageHeader();
        doc.font('Helvetica-Bold').fontSize(11.5).fillColor(COLORS.dark)
          .text('Responses (continued)', PAGE_MARGIN, y, { lineBreak: false });
        y += 18;
      }

      const rowBg = idx % 2 === 0 ? COLORS.white : COLORS.bgSoft;
      doc.save()
        .rect(PAGE_MARGIN, y, contentWidth, rH)
        .fillAndStroke(rowBg, COLORS.border)
        .moveTo(PAGE_MARGIN + labelColW, y)
        .lineTo(PAGE_MARGIN + labelColW, y + rH)
        .strokeColor(COLORS.border)
        .stroke()
        .restore();

      doc.font('Helvetica').fontSize(10).fillColor(COLORS.dark)
        .text(question, PAGE_MARGIN + tablePadX, y + tablePadY, {
          width: labelColW - tablePadX * 2,
        });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.dark)
        .text(answer, PAGE_MARGIN + labelColW + tablePadX, y + tablePadY, {
          width: valueColW - tablePadX * 2,
          align: 'right',
        });

      y += rH;
    });

    // ── Remarks (English) section (omitted when empty) ───────────────────────
    if (remarksText.length > 0) {
      y += 16;

      const boxPadX = 12;
      const boxPadY = 10;
      const fontSize = 10;
      const lineHeight = 14.5;
      const textWidth = contentWidth - boxPadX * 2;

      doc.font('Helvetica').fontSize(fontSize);
      const allLines = wrapTextToLines(doc, remarksText, textWidth);

      const minStartHeight = 18 + boxPadY * 2 + lineHeight * 2;
      if (y + minStartHeight > maxContentY) {
        doc.addPage();
        y = drawPageHeader();
      }

      let lineIdx = 0;
      let isFirstChunk = true;

      while (lineIdx < allLines.length) {
        const baseHeading = isNewForm ? 'Remarks' : 'Remarks (English)';
        const headingText = isFirstChunk ? baseHeading : `${baseHeading} (continued)`;
        doc.font('Helvetica-Bold').fontSize(11.5).fillColor(COLORS.dark)
          .text(headingText, PAGE_MARGIN, y, { lineBreak: false });
        y += 18;

        const availHeight = maxContentY - y - boxPadY * 2;
        const maxLinesHere = Math.max(1, Math.floor(availHeight / lineHeight));
        const chunkLines = allLines.slice(lineIdx, lineIdx + maxLinesHere);
        const boxHeight = Math.max(36, chunkLines.length * lineHeight + boxPadY * 2);

        doc.save()
          .roundedRect(PAGE_MARGIN, y, contentWidth, boxHeight, 4)
          .fillAndStroke(COLORS.bgSoft, COLORS.border)
          .restore();

        doc.font('Helvetica').fontSize(fontSize).fillColor(COLORS.dark);
        let textY = y + boxPadY;
        for (const line of chunkLines) {
          if (line.length > 0) {
            doc.text(line, PAGE_MARGIN + boxPadX, textY, {
              width: textWidth,
              lineBreak: false,
            });
          }
          textY += lineHeight;
        }

        y += boxHeight;
        lineIdx += chunkLines.length;
        isFirstChunk = false;

        if (lineIdx < allLines.length) {
          doc.addPage();
          y = drawPageHeader();
        }
      }
    }

    // ── Footer on every page ("Page 1 of N") ─────────────────────────────────
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    for (let i = 0; i < totalPages; i++) {
      doc.switchToPage(range.start + i);
      const prevBottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;

      const footerLineY = doc.page.height - PAGE_MARGIN - 18;
      const footerTextY = footerLineY + 6;

      doc.save()
        .moveTo(PAGE_MARGIN, footerLineY)
        .lineTo(PAGE_MARGIN + contentWidth, footerLineY)
        .lineWidth(0.5)
        .strokeColor(COLORS.border)
        .stroke()
        .restore();

      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.label)
        .text('Generated from EasyFin records', PAGE_MARGIN, footerTextY, {
          width: contentWidth * 0.65,
          lineBreak: false,
        });
      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.label)
        .text(`Page ${i + 1} of ${totalPages}`, PAGE_MARGIN + contentWidth * 0.65, footerTextY, {
          width: contentWidth * 0.35,
          align: 'right',
          lineBreak: false,
        });

      doc.page.margins.bottom = prevBottomMargin;
    }

    doc.end();
  });
}

module.exports = {
  buildFormPdf,
  resolveVisitCountsForPdf,
  getFormMeta,
  sanitizeHelvetica,
  getISTParts,
  formatShortDateKey,
  formatRs,
};
