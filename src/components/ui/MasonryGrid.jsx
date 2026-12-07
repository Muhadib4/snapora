import "../../styles/masonry.css";

export default function MasonryGrid({ children, className = "" }) {
  return <div className={`masonry-grid ${className}`.trim()}>{children}</div>;
}
