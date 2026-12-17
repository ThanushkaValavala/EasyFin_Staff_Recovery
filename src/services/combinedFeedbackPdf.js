const PDFDocument = require('pdfkit');
const { sanitizeHelvetica, formatRs } = require('./formPdf');
const { formatDateIST, formatDateTimeIST, isMissing } = require('./recoveryExportHelper');

const COLORS = {
  green: '#15803D',
  greenDark: '#14532D',
  greenSoft: '#F0FDF4',
  blue: '#1D4ED8',
  blueSoft: '#EFF6FF',
  dark: '#0F172A',
  muted: '#475569',
  label: '#64748B',
  border: '#CBD5E1',
  bgSoft: '#F8FAFC',
  white: '#FFFFFF',
  amber: '#B45309',
  red: '#B91C1C',
};

function clean(val, fallback = '-') {
  if (val === undefined || val === null) return fallback;
  const s = sanitizeHelvetica(String(val)).trim();
  return s || fallback;
}

function formatPaymentStatusLabel(status) {
  if (status === 'FULLY_PAID') return 'Fully Paid';
  if (status === 'PARTIALLY_PAID') return 'Partially Paid';
  if (status === 'NOT_PAID') return 'Money Not Paid';
  return status ? clean(status) : 'Not Specified';
}

/**
 * Build Combined Agent Feedback PDF for a single customer across Week 1..4.
 * @param {Object} params
 * @param {Object} params.loan - AdminCustomerLoan lean doc
 * @param {string} params.branch - Authenticated Admin branch
 * @param {Array<{ weekNumber: number, entries: Array<Object> }>} params.weeklySections - Non-empty weeks in order
 * @returns {Promise<Buffer>}
 */
function buildCombinedFeedbackPdf({ loan, branch, weeklySections }) {
  const PAGE_MARGIN = 42;
  const FOOTER_RESERVE = 38;

  const customerName = clean(loan?.name, 'Customer');
  const loanId = clean(loan?.memberId, '-');
  const branchText = clean(branch, 'Branch');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: `Combined Agent Feedback - ${loanId}`,
        Author: 'EasyFin Admin Portal',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const contentWidth = doc.page.width - PAGE_MARGIN * 2;
    const maxContentY = doc.page.height - PAGE_MARGIN - FOOTER_RESERVE;

    function drawPageHeader(weekNumber, isContinuation = false) {
      const topY = PAGE_MARGIN;
      const leftW = contentWidth * 0.6;
      const rightX = PAGE_MARGIN + leftW;
      const rightW = contentWidth - leftW;

      doc.font('Helvetica-Bold').fontSize(16).fillColor(COLORS.green)
        .text('EasyFin Recovery', PAGE_MARGIN, topY, { width: leftW, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.dark)
        .text('Combined Agent Feedback Report', PAGE_MARGIN, topY + 20, { width: leftW, lineBreak: false });

      const weekHeading = isContinuation
        ? `Week ${weekNumber} (Continued)`
        : `Week ${weekNumber}`;
      doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.greenDark)
        .text(weekHeading, rightX, topY + 2, { width: rightW, align: 'right', lineBreak: false });
      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted)
        .text(`Branch: ${branchText}`, rightX, topY + 19, { width: rightW, align: 'right', lineBreak: false });

      const lineY = topY + 40;
      doc.save()
        .moveTo(PAGE_MARGIN, lineY)
        .lineTo(PAGE_MARGIN + contentWidth, lineY)
        .lineWidth(1.5)
        .strokeColor(COLORS.green)
        .stroke()
        .restore();

      // Customer identification banner at top of every weekly page
      const bannerY = lineY + 10;
      const bannerH = 40;
      doc.save()
        .fillColor(COLORS.greenSoft)
        .strokeColor(COLORS.border)
        .lineWidth(0.8)
        .roundedRect(PAGE_MARGIN, bannerY, contentWidth, bannerH, 5)
        .fillAndStroke()
        .restore();

      const col1W = contentWidth * 0.44;
      const col2W = contentWidth * 0.28;
      const col3W = contentWidth * 0.28;

      doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.label)
        .text('CUSTOMER NAME', PAGE_MARGIN + 10, bannerY + 6, { width: col1W - 12, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.dark)
        .text(customerName, PAGE_MARGIN + 10, bannerY + 17, { width: col1W - 12, ellipsis: true, lineBreak: false });

      doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.label)
        .text('LOAN ID', PAGE_MARGIN + col1W, bannerY + 6, { width: col2W - 10, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.dark)
        .text(loanId, PAGE_MARGIN + col1W, bannerY + 17, { width: col2W - 10, ellipsis: true, lineBreak: false });

      doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.label)
        .text('MEMBER ID', PAGE_MARGIN + col1W + col2W, bannerY + 6, { width: col3W - 10, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.dark)
        .text(loanId, PAGE_MARGIN + col1W + col2W, bannerY + 17, { width: col3W - 10, ellipsis: true, lineBreak: false });

      return bannerY + bannerH + 14;
    }

    function ensureSpace(currentY, neededHeight, weekNumber) {
      if (currentY + neededHeight <= maxContentY) {
        return currentY;
      }
      doc.addPage();
      return drawPageHeader(weekNumber, true);
    }

    function drawSectionTitle(y, title, weekNumber) {
      y = ensureSpace(y, 26, weekNumber);
      doc.save()
        .fillColor(COLORS.bgSoft)
        .rect(PAGE_MARGIN, y, contentWidth, 20)
        .fill()
        .strokeColor(COLORS.border)
        .lineWidth(0.5)
        .rect(PAGE_MARGIN, y, contentWidth, 20)
        .stroke()
        .restore();
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.greenDark)
        .text(clean(title), PAGE_MARGIN + 8, y + 5, { width: contentWidth - 16, lineBreak: false });
      return y + 24;
    }

    function drawKeyValueRows(y, rows, weekNumber) {
      const labelW = 165;
      const valueW = contentWidth - labelW - 16;

      for (const row of rows) {
        const label = clean(row.label, '');
        const value = clean(row.value, '-');
        doc.font('Helvetica').fontSize(9.5);
        const valH = doc.heightOfString(value, { width: valueW });
        const rowH = Math.max(18, valH + 8);

        y = ensureSpace(y, rowH, weekNumber);

        doc.save()
          .strokeColor('#E2E8F0')
          .lineWidth(0.5)
          .moveTo(PAGE_MARGIN, y + rowH)
          .lineTo(PAGE_MARGIN + contentWidth, y + rowH)
          .stroke()
          .restore();

        doc.font('Helvetica-Bold').fontSize(8.8).fillColor(COLORS.muted)
          .text(label, PAGE_MARGIN + 8, y + 4, { width: labelW - 10 });

        doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(9.2)
          .fillColor(row.color || COLORS.dark)
          .text(value, PAGE_MARGIN + labelW, y + 4, { width: valueW });

        y += rowH;
      }
      return y + 8;
    }

    function drawTextBox(y, label, text, weekNumber) {
      const safeText = clean(text, '');
      if (!safeText) return y;

      doc.font('Helvetica').fontSize(9.2);
      const textH = doc.heightOfString(safeText, { width: contentWidth - 20 });
      const boxH = Math.max(34, textH + 22);

      // If a very long text box doesn't fit on current page, move to continuation page
      if (y + boxH > maxContentY && y > PAGE_MARGIN + 110) {
        doc.addPage();
        y = drawPageHeader(weekNumber, true);
      }

      doc.save()
        .fillColor(COLORS.white)
        .strokeColor(COLORS.border)
        .lineWidth(0.7)
        .roundedRect(PAGE_MARGIN, y, contentWidth, boxH, 4)
        .fillAndStroke()
        .restore();

      doc.font('Helvetica-Bold').fontSize(8).fillColor(COLORS.label)
        .text(clean(label).toUpperCase(), PAGE_MARGIN + 10, y + 6, {
          width: contentWidth - 20,
          lineBreak: false,
        });

      doc.font('Helvetica').fontSize(9.2).fillColor(COLORS.dark)
        .text(safeText, PAGE_MARGIN + 10, y + 17, {
          width: contentWidth - 20,
        });

      return y + boxH + 8;
    }

    weeklySections.forEach((section, sectionIdx) => {
      if (sectionIdx > 0) {
        doc.addPage();
      }
      const weekNumber = section.weekNumber;
      let y = drawPageHeader(weekNumber, false);

      section.entries.forEach((entry, entryIdx) => {
        if (section.entries.length > 1) {
          y = ensureSpace(y, 26, weekNumber);
          doc.save()
            .fillColor(COLORS.blueSoft)
            .rect(PAGE_MARGIN, y, contentWidth, 20)
            .fill()
            .restore();
          doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.blue)
            .text(
              `Submission ${entryIdx + 1} of ${section.entries.length} - Week ${weekNumber}`,
              PAGE_MARGIN + 8,
              y + 5,
              { width: contentWidth - 16, lineBreak: false }
            );
          y += 26;
        }

        // B. Assignment Information (no agent phone numbers)
        y = drawSectionTitle(y, 'Assignment Information', weekNumber);
        y = drawKeyValueRows(
          y,
          [
            { label: 'Week Number', value: `Week ${weekNumber}`, bold: true },
            { label: 'Agent Name', value: entry.agentName || '-', bold: true },
            { label: 'Agent Employee ID', value: entry.employeeId || '-' },
            { label: 'Assignment Date', value: formatDateIST(entry.assignmentDate) || '-' },
            { label: 'Recovery Submission Date', value: formatDateTimeIST(entry.submissionDate) || '-' },
          ],
          weekNumber
        );

        // C. Customer Visit Outcome
        y = drawSectionTitle(y, 'Customer Visit Outcome', weekNumber);
        const outcomeLabel = entry.customerOutcome || 'Not Specified';
        const outcomeColor =
          outcomeLabel === 'Customer Met'
            ? COLORS.green
            : outcomeLabel === 'Customer Not Met'
              ? COLORS.red
              : COLORS.dark;
        const visitRows = [
          { label: 'Visit Outcome', value: outcomeLabel, bold: true, color: outcomeColor },
        ];
        if (entry.customerNames && entry.customerNames.length > 0) {
          visitRows.push({ label: 'Person(s) Met', value: entry.customerNames.join(', ') });
        }
        y = drawKeyValueRows(y, visitRows, weekNumber);

        // D. Payment & Follow-up Outcome
        y = drawSectionTitle(y, 'Payment & Follow-up Details', weekNumber);
        const paymentRows = [];
        if (entry.customerMet === true) {
          paymentRows.push({
            label: 'Payment Status',
            value: formatPaymentStatusLabel(entry.paymentStatus),
            bold: true,
          });

          if (entry.paymentStatus === 'FULLY_PAID') {
            paymentRows.push({
              label: 'Actual Amount Paid',
              value: !isMissing(entry.amountPaid) ? formatRs(entry.amountPaid) : '-',
              bold: true,
              color: COLORS.greenDark,
            });
          } else if (entry.paymentStatus === 'PARTIALLY_PAID') {
            paymentRows.push({
              label: 'Actual Amount Paid',
              value: !isMissing(entry.amountPaid) ? formatRs(entry.amountPaid) : '-',
              bold: true,
              color: COLORS.greenDark,
            });
            if (!isMissing(entry.promisedAmount)) {
              paymentRows.push({
                label: 'Promised Amount',
                value: formatRs(entry.promisedAmount),
              });
            }
            if (entry.customerFollowUpDate) {
              paymentRows.push({
                label: 'Follow-up Date',
                value: formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate,
              });
            }
          } else if (entry.paymentStatus === 'NOT_PAID') {
            const fupText =
              entry.followUpGiven && entry.customerFollowUpDate
                ? formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate
                : 'Not given by the customer.';
            paymentRows.push({
              label: 'Follow-up Date',
              value: fupText,
            });
          } else {
            if (!isMissing(entry.amountPaid)) {
              paymentRows.push({
                label: 'Actual Amount Paid',
                value: formatRs(entry.amountPaid),
                bold: true,
              });
            }
            if (!isMissing(entry.promisedAmount)) {
              paymentRows.push({
                label: 'Promised Amount',
                value: formatRs(entry.promisedAmount),
              });
            }
            if (entry.customerFollowUpDate) {
              paymentRows.push({
                label: 'Follow-up Date',
                value: formatDateIST(entry.customerFollowUpDate) || entry.customerFollowUpDate,
              });
            }
          }
        } else if (entry.customerMet === false) {
          paymentRows.push({
            label: 'Customer Outcome',
            value: 'Customer Not Met',
            bold: true,
            color: COLORS.red,
          });
          if (entry.agentFollowUpDate) {
            paymentRows.push({
              label: 'Follow-up Date (Agent)',
              value: formatDateIST(entry.agentFollowUpDate) || entry.agentFollowUpDate,
            });
          }
        } else {
          paymentRows.push({ label: 'Payment Status', value: 'Not Specified' });
        }

        if (entry.nextVisitDate && entry.nextVisitDate !== entry.customerFollowUpDate && entry.nextVisitDate !== entry.agentFollowUpDate) {
          paymentRows.push({
            label: 'Next Visit Date',
            value: formatDateIST(entry.nextVisitDate) || entry.nextVisitDate,
          });
        }
        if (entry.addressNotFound !== null) {
          paymentRows.push({
            label: 'Address Not Found',
            value: entry.addressNotFound ? 'Yes' : 'No',
          });
        }
        if (entry.timesAssigned !== null) {
          paymentRows.push({ label: 'Times Assigned (at submission)', value: String(entry.timesAssigned) });
        }
        if (entry.timesMet !== null) {
          paymentRows.push({ label: 'Times Met (at submission)', value: String(entry.timesMet) });
        }

        y = drawKeyValueRows(y, paymentRows, weekNumber);

        // E. Additional Agent Feedback
        const hasAnyFeedbackText = Boolean(
          entry.conversationRemarks ||
            entry.visitRemarks ||
            entry.notMetReason ||
            entry.rawTranscript ||
            entry.nlpSummary
        );

        if (hasAnyFeedbackText) {
          y = drawSectionTitle(y, 'Additional Agent Feedback', weekNumber);
          if (entry.conversationRemarks) {
            y = drawTextBox(y, 'Customer Conversation Remarks', entry.conversationRemarks, weekNumber);
          }
          if (entry.visitRemarks && entry.visitRemarks !== entry.conversationRemarks) {
            y = drawTextBox(y, 'Recovery / Visit Remarks', entry.visitRemarks, weekNumber);
          }
          if (entry.notMetReason && entry.notMetReason !== entry.visitRemarks) {
            y = drawTextBox(y, 'Reason Customer Not Met', entry.notMetReason, weekNumber);
          }
          if (
            entry.rawTranscript &&
            entry.rawTranscript !== entry.visitRemarks &&
            entry.rawTranscript !== entry.conversationRemarks
          ) {
            y = drawTextBox(y, 'Voice-to-English Transcript', entry.rawTranscript, weekNumber);
          }
          if (
            entry.nlpSummary &&
            entry.nlpSummary !== entry.visitRemarks &&
            entry.nlpSummary !== entry.conversationRemarks
          ) {
            y = drawTextBox(y, 'Feedback Summary', entry.nlpSummary, weekNumber);
          }
        }

        if (entryIdx < section.entries.length - 1) {
          y += 8;
        }
      });
    });

    // Stamp consistent page numbering across all generated pages
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    for (let i = 0; i < totalPages; i += 1) {
      doc.switchToPage(range.start + i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;

      const footerLineY = doc.page.height - PAGE_MARGIN - 20;
      const footerTextY = footerLineY + 6;

      doc.save()
        .moveTo(PAGE_MARGIN, footerLineY)
        .lineTo(PAGE_MARGIN + contentWidth, footerLineY)
        .lineWidth(0.6)
        .strokeColor(COLORS.border)
        .stroke()
        .restore();

      doc.font('Helvetica').fontSize(8).fillColor(COLORS.label)
        .text(`EasyFin Recovery | Loan ID: ${loanId}`, PAGE_MARGIN, footerTextY, {
          width: contentWidth * 0.65,
          lineBreak: false,
        });
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.label)
        .text(`Page ${i + 1} of ${totalPages}`, PAGE_MARGIN + contentWidth * 0.65, footerTextY, {
          width: contentWidth * 0.35,
          align: 'right',
          lineBreak: false,
        });

      doc.page.margins.bottom = prevBottom;
    }

    doc.end();
  });
}

module.exports = {
  buildCombinedFeedbackPdf,
};
