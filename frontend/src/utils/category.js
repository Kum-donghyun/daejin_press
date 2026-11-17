/* ── 공통 카테고리 매핑 (메인/섹션/상세 페이지에서 동일하게 사용) ── */
export const CATEGORY_COLORS = {
  '대학뉴스':  '#003580',
  '학술·문화': '#c62828',
  '오피니언':  '#e65100',
  '기획특집':  '#00695c',
  '학생자치':  '#1565c0',
  '지역사회':  '#2e7d32',
};

// category 값이 없는 과거 기사용 하위 호환 매핑
const LEGACY_CAT_MAP = [
  { key: '문화면',      label: '학술·문화' },
  { key: '칼럼',        label: '오피니언' },
  { key: '기자한마디',  label: '오피니언' },
  { key: '조명탑',      label: '오피니언' },
  { key: '기획',        label: '기획특집' },
  { key: '지역사회',    label: '지역사회' },
  { key: '1면',         label: '대학뉴스' },
  { key: '2면',         label: '학술·문화' },
];

const DEFAULT_CAT = { label: '대학뉴스', color: '#003580' };

export function getCategoryTag(article) {
  if (!article) return DEFAULT_CAT;
  if (article.category && CATEGORY_COLORS[article.category]) {
    return { label: article.category, color: CATEGORY_COLORS[article.category] };
  }
  const sectionKey = article.section_key;
  if (sectionKey) {
    for (const c of LEGACY_CAT_MAP) {
      if (sectionKey.includes(c.key)) return { label: c.label, color: CATEGORY_COLORS[c.label] || '#003580' };
    }
  }
  return DEFAULT_CAT;
}
