// The brand kit fonts (see lib/design/fonts.ts). Each stylesheet declares the
// font in unicode-range slices, so a browser downloads only the slices a page
// actually draws. Import this module where a design or the kit is shown.
import "@fontsource/noto-sans-kr/400.css";
import "@fontsource/noto-sans-kr/700.css";
import "@fontsource/ibm-plex-sans-kr/400.css";
import "@fontsource/ibm-plex-sans-kr/700.css";
import "@fontsource/nanum-myeongjo/400.css";
import "@fontsource/nanum-myeongjo/700.css";
import "@fontsource/gowun-dodum/400.css";
import "@fontsource/black-han-sans/400.css";
// Variable faces (one file per unicode slice covers every weight); Latin only,
// so their Hangul comes from Noto Sans KR above.
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource-variable/fraunces/wght.css";
// Faces for scripts the kit's fonts lack or draw in Korean forms (see scriptFallback in lib/design/fonts.ts).
import "@fontsource/noto-sans-jp/400.css";
import "@fontsource/noto-sans-jp/700.css";
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/700.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-devanagari/700.css";
