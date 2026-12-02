const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function parseFenPlacement(fen) {
  const placement = (fen || '').split(' ')[0] || '8/8/8/8/8/8/8/8';
  const rows = placement.split('/');
  const board = [];
  for (let r = 0; r < 8; r++) {
    const row = [];
    const rowStr = rows[r] || '';
    for (const ch of rowStr) {
      if (/[1-8]/.test(ch)) {
        const empty = Number(ch);
        for (let k = 0; k < empty; k++) row.push(null);
      } else {
        row.push(ch);
      }
    }
    while (row.length < 8) row.push(null);
    board.push(row);
  }
  return board;
}

function findCheckedKingSquare(fen, isCheck) {
  if (!isCheck) return null;
  const parts = fen.split(' ');
  const turn = parts[1] === 'b' ? 'b' : 'w';
  const targetChar = turn === 'w' ? 'K' : 'k';
  const board = parseFenPlacement(fen);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === targetChar) {
        return `${FILES[c]}${8 - r}`;
      }
    }
  }
  return null;
}

function pieceSvgMarkup(pieceChar, x, y, size) {
  const isWhite = pieceChar === pieceChar.toUpperCase();
  const type = pieceChar.toLowerCase();
  const fill = isWhite ? '#F5F1E8' : '#181C1B';
  const stroke = isWhite ? '#1D2220' : '#E7E1D3';
  const detailStroke = isWhite ? '#1D2220' : '#B9C0BA';

  let shapes = '';
  switch (type) {
    case 'p':
      shapes = `
        <circle cx="22.5" cy="14" r="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
        <path d="M16.5 21.5c1.6-2 3.4-3 6-3s4.4 1 6 3c-1.4 3.4-1.8 6.5 2.5 11.5H14c4.3-5 3.9-8.1 2.5-11.5Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <rect x="11.5" y="33" width="22" height="4.5" rx="1.8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
      `;
      break;
    case 'r':
      shapes = `
        <path d="M12 10h4v3.5h4.5V10h4v3.5H29V10h4v7.5l-3 2.5v11.5l2.5 2.5v3.5h-20V34l2.5-2.5V20l-3-2.5V10Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <path d="M15 20h15M15 31.5h15" stroke="${detailStroke}" stroke-width="1.5"/>
      `;
      break;
    case 'n':
      shapes = `
        <path d="M13 37.5h19.5v-4l-2.5-2.5c0-6.5 1-14-3.5-18.5-1.5-1.5-4.5-2.5-6-2.5l-1.5-2.5-2.5 2.5-5 5.5 2 3 4.5-2.5c1.5 1.5 1.5 3.5-1 5.5-2.5 2-4.5 4.5-4 8.5l2.5 2.5v2.5Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="18.2" cy="15.2" r="1.3" fill="${detailStroke}"/>
      `;
      break;
    case 'b':
      shapes = `
        <circle cx="22.5" cy="8.5" r="2.5" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
        <path d="M22.5 11.5c-5 3.2-7.5 8.5-5.5 15l-2 4.5h15l-2-4.5c2-6.5-.5-11.8-5.5-15Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <path d="M19.5 19.5l6 6M25.5 19.5l-6 6" stroke="${detailStroke}" stroke-width="1.6" stroke-linecap="round"/>
        <rect x="11.5" y="33" width="22" height="4.5" rx="1.8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
      `;
      break;
    case 'q':
      shapes = `
        <circle cx="9.5" cy="13" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <circle cx="15.5" cy="9.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <circle cx="22.5" cy="8" r="2.2" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <circle cx="29.5" cy="9.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <circle cx="35.5" cy="13" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
        <path d="M10.5 15.5 14 29h17l3.5-13.5-6 8-4.5-11-3.5 11-4-11-6 8Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <rect x="12" y="31.5" width="21" height="5" rx="1.8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
      `;
      break;
    case 'k':
      shapes = `
        <path d="M22.5 6.5v6M19.5 9.5h6" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M22.5 13c-3 0-5.5 2-6.5 4.5-3.5-1.5-7 .5-7 5 0 4 3 7.5 6 9.5h15c3-2 6-5.5 6-9.5 0-4.5-3.5-6.5-7-5-1-2.5-3.5-4.5-6.5-4.5Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        <rect x="12" y="32" width="21" height="5" rx="1.8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
      `;
      break;
    default:
      return '';
  }

  return `<g transform="translate(${x}, ${y}) scale(${size / 45})">${shapes}</g>`;
}

export function renderBoardSvg(container, {
  fen,
  flipped = false,
  lastMove = null,
  isCheck = false,
  showPieces = true,
}) {
  const board = parseFenPlacement(fen);
  const checkSquare = findCheckedKingSquare(fen, isCheck);
  const sqSize = 64;
  const total = sqSize * 8;

  let rects = '';
  let highlights = '';
  let coords = '';
  let pieces = '';

  for (let viewRow = 0; viewRow < 8; viewRow++) {
    for (let viewCol = 0; viewCol < 8; viewCol++) {
      const boardRow = flipped ? 7 - viewRow : viewRow;
      const boardCol = flipped ? 7 - viewCol : viewCol;
      const squareName = `${FILES[boardCol]}${8 - boardRow}`;
      const isLight = (boardRow + boardCol) % 2 === 0;
      const x = viewCol * sqSize;
      const y = viewRow * sqSize;

      rects += `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" fill="${isLight ? '#D6CEBE' : '#4E6B5C'}"/>`;

      if (lastMove && (lastMove.from === squareName || lastMove.to === squareName)) {
        highlights += `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" fill="rgba(212, 161, 74, 0.45)"/>`;
      }

      if (checkSquare === squareName) {
        highlights += `<rect x="${x}" y="${y}" width="${sqSize}" height="${sqSize}" fill="rgba(200, 75, 49, 0.58)"/>`;
      }

      const coordColor = isLight ? '#364A3F' : '#EAE4D7';
      if (viewCol === 0) {
        coords += `<text x="${x + 4}" y="${y + 14}" font-size="11" font-weight="600" fill="${coordColor}">${8 - boardRow}</text>`;
      }
      if (viewRow === 7) {
        coords += `<text x="${x + sqSize - 11}" y="${y + sqSize - 5}" font-size="11" font-weight="600" fill="${coordColor}">${FILES[boardCol]}</text>`;
      }

      if (showPieces) {
        const pieceChar = board[boardRow][boardCol];
        if (pieceChar) {
          pieces += pieceSvgMarkup(pieceChar, x + 2, y + 2, sqSize - 4);
        }
      }
    }
  }

  container.innerHTML = `
    <svg viewBox="0 0 ${total} ${total}" role="img" aria-label="8 by 8 chessboard${showPieces ? '' : ' grid without pieces'}" xmlns="http://www.w3.org/2000/svg">
      <g>${rects}</g>
      <g>${highlights}</g>
      <g font-family="Public Sans, sans-serif">${coords}</g>
      <g>${pieces}</g>
    </svg>
  `;
}
