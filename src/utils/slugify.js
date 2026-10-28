export const slugify = (text, maxLength = 80) => {
  if (!text || typeof text !== 'string') {
    return '';
  }

  // NFC normalization preserves combined characters/matras in scripts like Devanagari
  const normalized = text.normalize('NFC').trim();

  // Keeps Unicode letters (\p{Letter}), combining marks/vowels (\p{Mark}), and numbers (\p{Number})
  let slug = normalized
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}\s-]/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (slug.length > maxLength) {
    slug = slug.slice(0, maxLength).replace(/-+$/, '');
  }

  return slug;
};

export default slugify;
