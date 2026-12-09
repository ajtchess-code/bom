// Falling snow behind the dashboard. The lights, harbor and colors are in app/ui.css under data-season="christmas".
export default function ChristmasDecor({ calm = false }: { calm?: boolean }) {
  return (
    <div className={calm ? "xmasSnow calm" : "xmasSnow"} aria-hidden="true">
      <i />
      <i />
    </div>
  );
}
