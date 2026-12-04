export const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[character] ?? character,
  );

// Event rows are operator data: only absolute HTTPS links may reach an href.
export const httpsUrlOrNull = (value: string | null): string | null => {
  if (value === null) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
};

// Blocks shared by every operational email so they read as one product.
export const detailRow = (label: string, value: string, last: boolean) =>
  `<p style="margin:0${last ? "" : " 0 8px"}"><strong>${label}:</strong> ${
    escapeHtml(value)
  }</p>`;

export const primaryButton = (url: string, label: string) =>
  `<tr><td style="padding:0 0 12px">
                <a href="${
    escapeHtml(url)
  }" target="_blank" rel="noopener noreferrer" style="display:block;padding:14px 20px;border-radius:8px;background:#00AEEF;color:#061018;font-weight:700;line-height:1.4;text-align:center;text-decoration:none">${label}</a>
              </td></tr>`;

export const secondaryButton = (url: string, label: string) =>
  `<tr><td>
                <a href="${
    escapeHtml(url)
  }" target="_blank" rel="noopener noreferrer" style="display:block;padding:13px 20px;border:1px solid #2D333B;border-radius:8px;color:#111318;font-weight:700;line-height:1.4;text-align:center;text-decoration:none">${label}</a>
              </td></tr>`;
