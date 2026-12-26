"use client";
import { useEffect, useState, type FormEvent } from "react";
import s from "./rankings.module.css";

const languages = { en: "English", ko: "한국어", zh: "中文", es: "Español", fr: "Français", de: "Deutsch", ru: "Русский", pt: "Português" };
type Language = keyof typeof languages;
const translations: Record<Language, string> = {
  en: "Port battle rankings|North America|Europe|Asia|Submit screenshots|Captain|Guild|Battles|Points|Damage|Kills|Deaths|Grade|Find a captain or guild|No published results yet.|Loading…|Port|Battle time (local)|Left guild tag|Right guild tag|One battle per submission. Choose 1–4 PNG, JPEG or WebP screenshots, up to 8 MB total. Officers review every submission before publication.|Send for review|Sent for review.|Check the details and images, then try again.|Already submitted.|Please try again later.|Language|Only verified non-alliance players are shown.|Region|Close",
  ko: "항구 전투 순위|북미|유럽|아시아|스크린샷 제출|선장|길드|전투|점수|피해량|격침|침몰|등급|선장 또는 길드 검색|공개된 결과가 없습니다.|불러오는 중…|항구|전투 시간 (현지 시간)|왼쪽 길드 태그|오른쪽 길드 태그|한 번에 한 전투만 제출하세요. PNG, JPEG 또는 WebP 스크린샷 1~4장, 총 8MB 이하입니다. 공개 전에 장교가 검토합니다.|검토 요청|검토를 요청했습니다.|정보와 이미지를 확인한 후 다시 시도하세요.|이미 제출되었습니다.|나중에 다시 시도하세요.|언어|확인된 동맹 외부 플레이어만 표시됩니다.|지역|닫기",
  es: "Clasificación de batallas portuarias|Norteamérica|Europa|Asia|Enviar capturas|Capitán|Gremio|Batallas|Puntos|Daño|Bajas|Muertes|Grado|Buscar capitán o gremio|Aún no hay resultados publicados.|Cargando…|Puerto|Hora de la batalla (local)|Sigla del gremio izquierdo|Sigla del gremio derecho|Una batalla por envío. Adjunta de 1 a 4 capturas PNG, JPEG o WebP, hasta 8 MB en total. Los oficiales revisan cada envío antes de publicarlo.|Enviar a revisión|Enviado a revisión.|Revisa los datos y las imágenes e inténtalo de nuevo.|Ya se ha enviado.|Inténtalo más tarde.|Idioma|Solo se muestran jugadores verificados ajenos a la alianza.|Región|Cerrar",
  fr: "Classement des batailles portuaires|Amérique du Nord|Europe|Asie|Envoyer des captures|Capitaine|Guilde|Batailles|Points|Dégâts|Navires coulés|Morts|Note|Rechercher un capitaine ou une guilde|Aucun résultat publié.|Chargement…|Port|Heure de la bataille (locale)|Sigle de la guilde à gauche|Sigle de la guilde à droite|Une bataille par envoi. Joignez 1 à 4 captures PNG, JPEG ou WebP, pour un total de 8 Mo maximum. Les officiers vérifient chaque envoi avant publication.|Soumettre pour vérification|Envoi en attente de vérification.|Vérifiez les données et les images puis réessayez.|Déjà envoyé.|Réessayez plus tard.|Langue|Seuls les joueurs vérifiés hors alliance sont affichés.|Région|Fermer",
  de: "Rangliste der Hafenschlachten|Nordamerika|Europa|Asien|Screenshots einreichen|Kapitän|Gilde|Schlachten|Punkte|Schaden|Versenkungen|Tode|Note|Kapitän oder Gilde suchen|Noch keine Ergebnisse veröffentlicht.|Laden…|Hafen|Schlachtzeit (Ortszeit)|Linkes Gildenkürzel|Rechtes Gildenkürzel|Eine Schlacht pro Einsendung. Wähle 1–4 Screenshots als PNG, JPEG oder WebP mit insgesamt maximal 8 MB. Offiziere prüfen jede Einsendung vor der Veröffentlichung.|Zur Prüfung senden|Zur Prüfung gesendet.|Bitte Angaben und Bilder überprüfen und erneut versuchen.|Bereits eingereicht.|Bitte später erneut versuchen.|Sprache|Nur bestätigte Spieler außerhalb der Allianz werden angezeigt.|Region|Schließen",
  ru: "Рейтинг портовых сражений|Северная Америка|Европа|Азия|Отправить скриншоты|Капитан|Гильдия|Бои|Очки|Урон|Потоплено|Гибели|Оценка|Найти капитана или гильдию|Опубликованных результатов пока нет.|Загрузка…|Порт|Время боя (местное)|Тег гильдии слева|Тег гильдии справа|Одна заявка на бой. Выберите 1–4 скриншота PNG, JPEG или WebP общим размером до 8 МБ. Перед публикацией офицеры проверяют каждую заявку.|Отправить на проверку|Отправлено на проверку.|Проверьте данные и изображения и повторите попытку.|Уже отправлено.|Повторите попытку позже.|Язык|Показаны только проверенные игроки вне альянса.|Регион|Закрыть",
  zh: "港口战排行榜|北美|欧洲|亚洲|提交截图|船长|公会|战斗场次|积分|伤害|击沉|阵亡|评级|搜索船长或公会|暂无已发布的战绩。|加载中…|港口|战斗时间（当地时间）|左侧公会标签|右侧公会标签|每次提交一场战斗。请选择 1 至 4 张 PNG、JPEG 或 WebP 截图，总大小不超过 8 MB。军官将在发布前审核所有提交内容。|提交审核|已提交审核。|请检查信息和图片后重试。|已经提交。|请稍后再试。|语言|仅显示已核实的非联盟玩家。|地区|关闭",
  pt: "Classificação das batalhas portuárias|América do Norte|Europa|Ásia|Enviar capturas de tela|Capitão|Guilda|Batalhas|Pontos|Dano|Abates|Mortes|Nota|Buscar capitão ou guilda|Ainda não há resultados publicados.|Carregando…|Porto|Horário da batalha (local)|Sigla da guilda à esquerda|Sigla da guilda à direita|Uma batalha por envio. Selecione de 1 a 4 capturas PNG, JPEG ou WebP com até 8 MB no total. Os oficiais analisam cada envio antes da publicação.|Enviar para análise|Enviado para análise.|Verifique os dados e as imagens e tente novamente.|Já enviado.|Tente novamente mais tarde.|Idioma|Apenas jogadores verificados de fora da aliança são exibidos.|Região|Fechar",
};
const regions = ["NA", "EU", "AS"];
const url = "/api/public-rankings";
type Player = {
  name: string;
  guild: string;
  battles: number;
  points: number;
  damage: number;
  kills: number;
  deaths: number;
  grade: string;
};
export default function Rankings() {
  const [lang, setLang] = useState<Language>("en"),
    [region, setRegion] = useState("NA"),
    [q, setQ] = useState("");
  const [rows, setRows] = useState<Player[] | null>(null),
    [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(0);
  useEffect(() => {
    const l = localStorage.getItem("bom-public-language") ?? navigator.language.split("-")[0];
    if (Object.hasOwn(languages, l)) setLang(l as Language);
  }, []);
  useEffect(() => {
    const ac = new AbortController();
    setRows(null);
    setFailed(false);
    fetch(url + "?region=" + region, { signal: ac.signal, cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!ac.signal.aborted) setRows(data.players);
      })
      .catch(() => {
        if (!ac.signal.aborted) setFailed(true);
      });
    return () => ac.abort();
  }, [region]);
  const t = translations[lang].split("|");
  const fmt = new Intl.NumberFormat(lang);
  const list = rows
    ?.map((r, i) => ({ ...r, rank: i + 1 }))
    .filter((r) => (r.name + " " + r.guild).toLowerCase().includes(q.trim().toLowerCase()));
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form),
      files = data.getAll("files") as File[];
    if (!files.length || files.length > 4 || files.reduce((n, f) => n + f.size, 0) > 8388608) {
      setMessage(23);
      return;
    }
    setBusy(true);
    setMessage(0);
    try {
      const images = await Promise.all(
        files.map(
          (f) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
              reader.readAsDataURL(f);
            }),
        ),
      );
      const body = {
        images,
        port: data.get("port"),
        region: data.get("region"),
        startsAt: new Date(String(data.get("time"))).toISOString(),
        left: data.get("left"),
        right: data.get("right"),
      };
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setMessage(r.status === 202 ? 22 : r.status === 409 ? 24 : r.status === 400 || r.status === 413 ? 23 : 25);
      if (r.status === 202) form.reset();
    } catch {
      setMessage(25);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.page} lang={lang}>
      <header>
        <a href="/">BAND OF MISFITS</a>
        <select
          aria-label={t[26]}
          value={lang}
          onChange={(e) => {
            setLang(e.target.value as Language);
            localStorage.setItem("bom-public-language", e.target.value);
          }}
        >
          {Object.entries(languages).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </header>
      <h1>{t[0]}</h1>
      <p>{t[27]}</p>
      <nav aria-label={t[28]}>
        {regions.map((r, i) => (
          <button
            key={r}
            aria-pressed={region === r}
            disabled={busy}
            onClick={() => {
              setRegion(r);
              setQ("");
            }}
          >
            {t[i + 1]}
          </button>
        ))}
        <button
          className={s.action}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            setMessage(0);
          }}
          disabled={busy}
        >
          {t[open ? 29 : 4]}
        </button>
      </nav>
      {open && (
        <form onSubmit={send}>
          <p>{t[20]}</p>
          <label>
            {t[28]}
            <select name="region" defaultValue={region}>
              {regions.map((r, i) => (
                <option key={r} value={r}>
                  {t[i + 1]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t[16]}
            <input name="port" maxLength={80} required />
          </label>
          <label>
            {t[17]}
            <input type="datetime-local" name="time" required />
          </label>
          <label>
            {t[18]}
            <input name="left" maxLength={20} required />
          </label>
          <label>
            {t[19]}
            <input name="right" maxLength={20} required />
          </label>
          <label>
            {t[4]}
            <input name="files" type="file" accept="image/jpeg,image/png,image/webp" multiple required />
          </label>
          <button className={s.action} disabled={busy}>
            {t[busy ? 15 : 21]}
          </button>
          {message > 0 && <p role="status">{t[message]}</p>}
        </form>
      )}
      <input type="search" aria-label={t[13]} placeholder={t[13]} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className={s.scroll}>
        <table>
          <thead>
            <tr>
              {["#", ...t.slice(5, 13)].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list?.map((r) => (
              <tr key={r.rank}>
                <td>{r.rank}</td>
                <td>{r.name}</td>
                <td>{r.guild}</td>
                <td>{fmt.format(r.battles)}</td>
                <td>
                  <strong>{fmt.format(r.points)}</strong>
                </td>
                <td>{fmt.format(r.damage)}</td>
                <td>{fmt.format(r.kills)}</td>
                <td>{fmt.format(r.deaths)}</td>
                <td>{r.grade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!list?.length && <p role="status">{t[failed ? 25 : rows ? 14 : 15]}</p>}
    </div>
  );
}
