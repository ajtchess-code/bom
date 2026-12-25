// Only display strings are translated. IDs, API values, timestamps and names stay canonical.
export const languages=['ko','ru','es','zh'];
const rows=`
Port Battle Officers|항구전 장교|Офицеры портовых боёв|Oficiales de batallas portuarias|港口战军官
Port Battle Schedule|항구전 일정|Расписание боёв за порты|Calendario de batallas portuarias|港口战日程
Schedule a Port Battle|항구전 예약|Назначить бой за порт|Programar batalla portuaria|安排港口战
Active Port Battle Signups|진행 중인 항구전 신청|Запись на бои за порты|Inscripciones abiertas|正在报名的港口战
Rosters Index|함대 명단 목록|Списки флотов|Índice de flotas|舰队名单列表
No active signups.|신청할 전투가 없습니다.|Открытой записи нет.|No hay inscripciones abiertas.|没有正在报名的港口战。
No active rosters.|명단이 없습니다.|Активных списков нет.|No hay listas activas.|没有舰队名单。
No port battles scheduled.|예정된 항구전이 없습니다.|Бои за порты не назначены.|No hay batallas programadas.|尚未安排港口战。
Signup post pending.|신청 게시물 대기 중.|Ожидается запись.|Inscripción pendiente.|报名帖尚未发布。
Roster post pending.|명단 게시물 대기 중.|Ожидается список.|Lista pendiente.|名单帖尚未发布。
Open signup|신청 보기|Открыть запись|Ver inscripción|查看报名
Open roster|명단 보기|Открыть список|Ver lista|查看名单
Sign Up for ALL Port Battles|모든 항구전 신청|Записаться на все бои|Inscribirme en todas las batallas|报名所有港口战
Sign up for port battles|항구전 신청|Запись на бои за порты|Inscripción a batallas|港口战报名
I can no longer attend|참가 취소|Не смогу участвовать|Ya no puedo asistir|我无法参加了
View My Signup|내 신청 보기|Моя заявка|Ver mi inscripción|查看我的报名
Choose the Port Battle you can no longer attend.|불참할 항구전을 선택하세요.|Выберите бой, в котором не сможете участвовать.|Elige la batalla a la que no podrás asistir.|选择你无法参加的港口战。
Choose signup to remove|취소할 신청 선택|Выберите заявку|Elige la inscripción que quieres cancelar|选择要取消的报名
You have no open signups.|진행 중인 신청이 없습니다.|У вас нет открытых заявок.|No tienes inscripciones abiertas.|你没有正在进行的报名。
Your signup was removed.|신청이 취소되었습니다.|Заявка удалена.|Se canceló tu inscripción.|已取消你的报名。
Your signup, roles and place in the fleet for this Port Battle have been removed.|이 항구전 신청과 역할 및 함대 배정이 취소되었습니다.|Ваша заявка, роли и место во флоте для этого боя удалены.|Se retiraron tu inscripción, tus roles y tu plaza en la flota para esta batalla.|你在这场港口战中的报名、职责和舰队位置已被移除。
You are not signed up for this Port Battle.|이 항구전에 신청하지 않았습니다.|Вы не записаны на этот бой.|No te has inscrito en esta batalla.|你没有报名这场港口战。
Your Signup|내 신청|Ваша заявка|Tu inscripción|我的报名
Status|상태|Статус|Estado|状态
Roles|역할|Роли|Roles|职责
Duties|임무|Обязанности|Tareas|任务
In the fleet as|함대 배정|Во флоте|Puesto en la flota|舰队位置
Not placed yet|미배정|Пока не назначено|Sin asignar|尚未安排
None|없음|Нет|Ninguno|无
No players signed up yet.|아직 신청자가 없습니다.|Пока никто не записался.|Aún no hay inscritos.|还没有玩家报名。
Battle starts|전투 시작|Начало боя|Inicio|战斗开始
Time to be set|시간 미정|Время уточняется|Hora por definir|时间待定
Battle of|항구전|Бой за|Batalla de|港口战：
Signups|참가 신청|Запись|Inscripciones|报名
Sign up|참가 신청|Записаться|Inscribirme|报名
Attending|참가|Участвуют|Asistentes|参加
Running Late|지각|Опаздываю|Llegaré tarde|会迟到
Tensioning (not in PB)|긴장도 상승 (항구전 불참)|Напряжение (без боя)|Generar tensión (sin participar)|协助提升紧张度（不参战）
On Standby|대기 명단|В резерве|En espera|候补
Standby|대기|Резерв|Reserva|候补
Late|지각|Опоздание|Retraso|迟到
Open|신청 가능|Открыто|Abierta|开放
Closed|마감|Закрыто|Cerrada|已截止
Confirmed|확정|Подтверждено|Confirmados|已确认
Roster|명단|Состав|Flota|名单
player still remaining to confirm for the port battle.|명 추가 확정 필요|ещё нужно подтвердить|por confirmar|名玩家仍需确认参加港口战。
players still remaining to confirm for the port battle.|명 추가 확정 필요|ещё нужно подтвердить|por confirmar|名玩家仍需确认参加港口战。
Previous page|이전 페이지|Назад|Anterior|上一页
Next page|다음 페이지|Далее|Siguiente|下一页
Rate TBD|등급 미정|Ранг уточняется|Rango por definir|等级待定
Attacker|공격|Атакующая сторона|Atacante|进攻方
Defender|방어|Оборона|Defensor|防守方
Signups for this battle are closed.|이 전투 신청은 마감되었습니다.|Запись на этот бой закрыта.|La inscripción a esta batalla está cerrada.|这场战斗的报名已截止。
There are no open port battles right now.|현재 신청 가능한 항구전이 없습니다.|Сейчас нет открытых боёв.|No hay batallas abiertas.|目前没有开放报名的港口战。
Signups are closed. No attendance is required.|신청이 마감되었습니다. 참가할 필요가 없습니다.|Запись закрыта. Участие не требуется.|Inscripción cerrada. No es necesario asistir.|报名已截止，无需参加。
Cancelled by an officer.|장교가 취소했습니다.|Отменено офицером.|Cancelada por un oficial.|已由军官取消。
Cancelled|취소됨|Отменено|Cancelada|已取消
Roster preserved for history|기록용 명단|Архивный состав|Lista archivada|名单已存档
No signups|신청 없음|Нет заявок|Sin inscripciones|没有报名
How many minutes late?|몇 분 늦으시나요?|На сколько минут опоздаете?|¿Cuántos minutos de retraso?|会迟到多少分钟？
Enter a whole number from 5 to 60 minutes.|5~60 사이의 정수(분)를 입력하세요.|Введите целое число от 5 до 60 минут.|Introduce de 5 a 60 minutos en números enteros.|请输入 5 到 60 之间的整数（分钟）。
Up to three roles. Clear it to leave this battle.|역할을 최대 3개 선택하세요. 모두 지우면 참가가 취소됩니다.|До трёх ролей. Снимите все, чтобы выйти из боя.|Hasta tres roles. Borra la selección para retirarte de esta batalla.|最多选择三个职责。全部清空即退出这场战斗。
Pick up to three roles.|역할을 최대 3개 선택하세요.|Выберите до трёх ролей.|Elige hasta tres roles.|最多选择三个职责。
Up to three roles, or leave empty to skip this battle.|역할을 최대 3개 선택하거나 비워 두면 이 전투를 건너뜁니다.|До трёх ролей. Оставьте поле пустым, чтобы пропустить бой.|Hasta tres roles. Deja el campo vacío para omitir la batalla.|最多选择三个职责，留空则跳过这场战斗。
Choose your roles|역할 선택|Выберите роли|Elige tus roles|选择你的职责
Skip this battle|이 전투 건너뛰기|Пропустить бой|Omitir batalla|跳过这场战斗
For every battle you join|참가하는 모든 전투에 적용|Для всех выбранных боёв|Para cada batalla elegida|适用于你参加的每场战斗
Officers make the final assignments.|최종 배정은 장교가 결정합니다.|Окончательное решение принимают офицеры.|Los oficiales deciden la asignación final.|最终安排由军官决定。
I can play Horn|나팔 사용 가능|Могу дать сигнал горном|Puedo tocar el cuerno|我可以吹号角
I can carry the Gold Flare|금색 신호탄 휴대 가능|Могу взять золотую ракету|Puedo llevar la bengala dorada|我可以携带金色信号弹
Choose my roles|내 역할 선택|Выбрать роли|Elegir mis roles|选择我的职责
Edit my signups|신청 수정|Изменить заявки|Editar inscripciones|修改我的报名
Pick at least one role to sign up.|역할을 하나 이상 선택하세요.|Выберите хотя бы одну роль.|Elige al menos un rol para inscribirte.|至少选择一个职责才能报名。
No changes.|변경 사항 없음.|Без изменений.|Sin cambios.|没有变更。
left this battle|참가 취소|заявка снята|te retiraste de la batalla|已退出这场战斗
signups are closed|신청 마감|запись закрыта|inscripciones cerradas|报名已截止
couldn't save|저장 실패|не удалось сохранить|no se pudo guardar|保存失败
Horn Primary|주 나팔|Основной горн|Cuerno principal|主号角
Horn Secondary|보조 나팔|Запасной горн|Cuerno secundario|副号角
Gold Flare|금색 신호탄|Золотая ракета|Bengala dorada|金色信号弹
Red Flare|빨간 신호탄|Красная ракета|Bengala roja|红色信号弹
Blue Flare|파란 신호탄|Синяя ракета|Bengala azul|蓝色信号弹
Horn|나팔|Горн|Cuerno|号角
Fleet Commander|함대 지휘관|Командующий флотом|Comandante de flota|舰队指挥官
Flank Commander|측면 지휘관|Командир фланга|Comandante de flanco|侧翼指挥官
Siege Commander|공성 지휘관|Командир осады|Comandante de asedio|攻城指挥官
Mainline|주력 전열|Основная линия|Línea principal|主战线
Flank|측면|Фланг|Flanco|侧翼
Edge|외곽|Край|Extremo|边缘
Heavy|중형함|Тяжёлые|Pesados|重型
Combat|전투함|Боевые|Combate|战斗型
Siege|공성|Осада|Asedio|攻城
Flanker|측면 기동|Фланговые|Flanqueo|侧翼手
Barrels|화약통|Бочки|Barriles|火药桶
started|시작됨|начался|iniciada|已开始
Port Battle|항구전|Бой за порт|Batalla portuaria|港口战
`.trim().split('\n').map(x=>x.split('|')).sort((a,b)=>b[0].length-a[0].length);
const dict=new Map(rows.map(r=>[r[0].toLowerCase(),r]));
const phrases=new RegExp('(?<![a-z])(?:'+rows.map(([k])=>k.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('|')+')(?![a-z])','gi');
export function translate(s,lang){
 const i=languages.indexOf(lang);
 if(i<0)return s;
 if(/^Guild service:/.test(s))return ['처리하지 못했습니다. 권한과 신청 상태를 확인한 후 다시 시도하세요.','Не удалось выполнить действие. Проверьте права и статус заявки.','No se pudo completar la acción. Comprueba los permisos y la inscripción.','无法完成操作。请检查权限和报名状态后重试。'][i];
 const hold=[];
 const masked=s.replace(/https?:\/\/[^\s)]+|<[^>\n]+>|^• [^\n]*?(?= · |$)|(?<=Battle of )[^\n*]+?(?= — |\*\*|$)|\*\*[^*\n]+\*\*(?=: | vs\.? )|(?<=vs\.? )[^\n]+|(?<=Your Signup — )[^\n]+/gm,x=>'\u0001'+(hold.push(x)-1)+'\u0002');
 return masked.replace(/Page (\d+) of (\d+)/g,'$1 / $2')
 .replace(/(\d+)(?:st|nd|rd|th) rate/gi,['$1급','Ранг $1','Rango $1','$1级'][i])
 .replace(/\bin (\d+)( min|h| days)\b/g,(_,n,u)=>[n+({' min':'분',h:'시간',' days':'일'}[u])+' 후','через '+n+({' min':' мин',h:' ч',' days':' дн.'}[u]),'en '+n+({' min':' min',h:' h',' days':' días'}[u]),n+({' min':' 分钟',h:' 小时',' days':' 天'}[u])+'后'][i])
 .replace(/couldn't save \([^)]*\)/g,"couldn't save")
 .replace(phrases,x=>dict.get(x.toLowerCase())[i+1])
 .replace(/\u0001(\d+)\u0002/g,(_,n)=>hold[n]);
}
const fields=new Set(['content','label','description','title','placeholder','footer','text']);
export function localize(value,lang,field='content',parent={}){
 if(typeof value==='string'){
  if(field==='url'&&languages.includes(lang)){
   return value.replace(/(\/wosb\/pb\/pb-(?:signups|schedule|officers)-banner)\.png(?=\?|$)/,`$1.${lang}.webp`);
  }
  if(field==='custom_id'&&/^pb(?:ops)?:/.test(value)){
   const id=lang+'|'+value;if(id.length>100)throw Error('PB control ID too long');return id;
  }
  if(!fields.has(field)||field==='label'&&/^[0-9a-f-]{16,}$/i.test(parent.value||''))return value;
  const text=translate(value,lang);
  const limit=field==='label'?(parent.type===2?80:parent.type===18||parent.type===4?45:100):field==='title'?45:field==='description'&&parent.type===18?100:Infinity;
  return text.length>limit?text.slice(0,limit-1)+'…':text;
 }
 if(!value||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(v=>localize(v,lang,field));
 if(value.toJSON)value=value.toJSON();
 return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,localize(v,lang,k,value)]));
}
export function route(i){
 const m=/^(ko|ru|es|zh)\|(pb(?:ops)?:.+)$/.exec(i.customId||'');
 if(!m)return;
 i.customId=m[2];
 for(const name of ['reply','followUp','editReply','update','showModal']){
  if(typeof i[name]!=='function')continue;
  const original=i[name].bind(i);
  i[name]=(value,...rest)=>original(localize(value,m[1]),...rest);
 }
 return m[1];
}
