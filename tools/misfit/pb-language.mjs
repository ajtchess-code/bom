// Only display strings are translated. IDs, API values, timestamps and names stay canonical.
export const languages=['ko','ru','es'];
const rows=`
Port Battle Schedule|항구전 일정|Расписание боёв за порты|Calendario de batallas portuarias
Schedule a Port Battle|항구전 예약|Назначить бой за порт|Programar batalla portuaria
Active Port Battle Signups|진행 중인 항구전 신청|Запись на бои за порты|Inscripciones abiertas
Rosters Index|함대 명단 목록|Списки флотов|Índice de flotas
No active signups.|신청할 전투가 없습니다.|Открытой записи нет.|No hay inscripciones abiertas.
No active rosters.|명단이 없습니다.|Активных списков нет.|No hay listas activas.
No port battles scheduled.|예정된 항구전이 없습니다.|Бои за порты не назначены.|No hay batallas programadas.
Signup post pending.|신청 게시물 대기 중.|Ожидается запись.|Inscripción pendiente.
Roster post pending.|명단 게시물 대기 중.|Ожидается список.|Lista pendiente.
Open signup|신청 보기|Открыть запись|Ver inscripción
Open roster|명단 보기|Открыть список|Ver lista
Sign Up for ALL Port Battles|모든 항구전 신청|Записаться на все бои|Inscribirme en todas las batallas
Sign up for port battles|항구전 신청|Запись на бои за порты|Inscripción a batallas
I can no longer attend|참가 취소|Не смогу участвовать|Ya no puedo asistir
View My Signup|내 신청 보기|Моя заявка|Ver mi inscripción
Choose the Port Battle you can no longer attend.|불참할 항구전을 선택하세요.|Выберите бой, в котором не сможете участвовать.|Elige la batalla a la que no podrás asistir.
Choose signup to remove|취소할 신청 선택|Выберите заявку|Elige la inscripción que quieres cancelar
You have no open signups.|진행 중인 신청이 없습니다.|У вас нет открытых заявок.|No tienes inscripciones abiertas.
Your signup was removed.|신청이 취소되었습니다.|Заявка удалена.|Se canceló tu inscripción.
Your signup, roles and place in the fleet for this Port Battle have been removed.|이 항구전 신청과 역할 및 함대 배정이 취소되었습니다.|Ваша заявка, роли и место во флоте для этого боя удалены.|Se retiraron tu inscripción, tus roles y tu plaza en la flota para esta batalla.
You are not signed up for this Port Battle.|이 항구전에 신청하지 않았습니다.|Вы не записаны на этот бой.|No te has inscrito en esta batalla.
Your Signup|내 신청|Ваша заявка|Tu inscripción
Status|상태|Статус|Estado
Roles|역할|Роли|Roles
Duties|임무|Обязанности|Tareas
In the fleet as|함대 배정|Во флоте|Puesto en la flota
Not placed yet|미배정|Пока не назначено|Sin asignar
None|없음|Нет|Ninguno
No players signed up yet.|아직 신청자가 없습니다.|Пока никто не записался.|Aún no hay inscritos.
Battle starts|전투 시작|Начало боя|Inicio
Time to be set|시간 미정|Время уточняется|Hora por definir
Battle of|항구전|Бой за|Batalla de
Signups|참가 신청|Запись|Inscripciones
Sign up|참가 신청|Записаться|Inscribirme
Attending|참가|Участвуют|Asistentes
Running Late|지각|Опаздываю|Llegaré tarde
Tensioning (not in PB)|긴장도 상승 (항구전 불참)|Напряжение (без боя)|Generar tensión (sin participar)
On Standby|대기 명단|В резерве|En espera
Standby|대기|Резерв|Reserva
Late|지각|Опоздание|Retraso
Open|신청 가능|Открыто|Abierta
Closed|마감|Закрыто|Cerrada
Confirmed|확정|Подтверждено|Confirmados
Roster|명단|Состав|Flota
player still remaining to confirm for the port battle.|명 추가 확정 필요|ещё нужно подтвердить|por confirmar
players still remaining to confirm for the port battle.|명 추가 확정 필요|ещё нужно подтвердить|por confirmar
Previous page|이전 페이지|Назад|Anterior
Next page|다음 페이지|Далее|Siguiente
Rate TBD|등급 미정|Ранг уточняется|Rango por definir
Attacker|공격|Атакующая сторона|Atacante
Defender|방어|Оборона|Defensor
Signups for this battle are closed.|이 전투 신청은 마감되었습니다.|Запись на этот бой закрыта.|La inscripción a esta batalla está cerrada.
There are no open port battles right now.|현재 신청 가능한 항구전이 없습니다.|Сейчас нет открытых боёв.|No hay batallas abiertas.
Signups are closed. No attendance is required.|신청이 마감되었습니다. 참가할 필요가 없습니다.|Запись закрыта. Участие не требуется.|Inscripción cerrada. No es necesario asistir.
Cancelled by an officer.|장교가 취소했습니다.|Отменено офицером.|Cancelada por un oficial.
Cancelled|취소됨|Отменено|Cancelada
Roster preserved for history|기록용 명단|Архивный состав|Lista archivada
No signups|신청 없음|Нет заявок|Sin inscripciones
How many minutes late?|몇 분 늦으시나요?|На сколько минут опоздаете?|¿Cuántos minutos de retraso?
Enter a whole number from 5 to 60 minutes.|5~60 사이의 정수(분)를 입력하세요.|Введите целое число от 5 до 60 минут.|Introduce de 5 a 60 minutos en números enteros.
Up to three roles. Clear it to leave this battle.|역할을 최대 3개 선택하세요. 모두 지우면 참가가 취소됩니다.|До трёх ролей. Снимите все, чтобы выйти из боя.|Hasta tres roles. Borra la selección para retirarte de esta batalla.
Pick up to three roles.|역할을 최대 3개 선택하세요.|Выберите до трёх ролей.|Elige hasta tres roles.
Up to three roles, or leave empty to skip this battle.|역할을 최대 3개 선택하거나 비워 두면 이 전투를 건너뜁니다.|До трёх ролей. Оставьте поле пустым, чтобы пропустить бой.|Hasta tres roles. Deja el campo vacío para omitir la batalla.
Choose your roles|역할 선택|Выберите роли|Elige tus roles
Skip this battle|이 전투 건너뛰기|Пропустить бой|Omitir batalla
For every battle you join|참가하는 모든 전투에 적용|Для всех выбранных боёв|Para cada batalla elegida
Officers make the final assignments.|최종 배정은 장교가 결정합니다.|Окончательное решение принимают офицеры.|Los oficiales deciden la asignación final.
I can play Horn|나팔 사용 가능|Могу дать сигнал горном|Puedo tocar el cuerno
I can carry the Gold Flare|금색 신호탄 휴대 가능|Могу взять золотую ракету|Puedo llevar la bengala dorada
Choose my roles|내 역할 선택|Выбрать роли|Elegir mis roles
Edit my signups|신청 수정|Изменить заявки|Editar inscripciones
Pick at least one role to sign up.|역할을 하나 이상 선택하세요.|Выберите хотя бы одну роль.|Elige al menos un rol para inscribirte.
No changes.|변경 사항 없음.|Без изменений.|Sin cambios.
left this battle|참가 취소|заявка снята|te retiraste de la batalla
signups are closed|신청 마감|запись закрыта|inscripciones cerradas
couldn't save|저장 실패|не удалось сохранить|no se pudo guardar
Horn Primary|주 나팔|Основной горн|Cuerno principal
Horn Secondary|보조 나팔|Запасной горн|Cuerno secundario
Gold Flare|금색 신호탄|Золотая ракета|Bengala dorada
Red Flare|빨간 신호탄|Красная ракета|Bengala roja
Blue Flare|파란 신호탄|Синяя ракета|Bengala azul
Horn|나팔|Горн|Cuerno
Fleet Commander|함대 지휘관|Командующий флотом|Comandante de flota
Flank Commander|측면 지휘관|Командир фланга|Comandante de flanco
Siege Commander|공성 지휘관|Командир осады|Comandante de asedio
Mainline|주력 전열|Основная линия|Línea principal
Flank|측면|Фланг|Flanco
Edge|외곽|Край|Extremo
Heavy|중형함|Тяжёлые|Pesados
Combat|전투함|Боевые|Combate
Siege|공성|Осада|Asedio
Flanker|측면 기동|Фланговые|Flanqueo
Barrels|화약통|Бочки|Barriles
started|시작됨|начался|iniciada
Port Battle|항구전|Бой за порт|Batalla portuaria
`.trim().split('\n').map(x=>x.split('|')).sort((a,b)=>b[0].length-a[0].length);
const dict=new Map(rows.map(r=>[r[0].toLowerCase(),r]));
const phrases=new RegExp('(?<![a-z])(?:'+rows.map(([k])=>k.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('|')+')(?![a-z])','gi');
export function translate(s,lang){
 const i=languages.indexOf(lang);
 if(i<0)return s;
 if(/^Guild service:/.test(s))return ['처리하지 못했습니다. 권한과 신청 상태를 확인한 후 다시 시도하세요.','Не удалось выполнить действие. Проверьте права и статус заявки.','No se pudo completar la acción. Comprueba los permisos y la inscripción.'][i];
 const hold=[];
 const masked=s.replace(/https?:\/\/[^\s)]+|<[^>\n]+>|^• [^\n]*?(?= · |$)|(?<=Battle of )[^\n*]+?(?= — |\*\*|$)|\*\*[^*\n]+\*\*(?=: | vs\.? )|(?<=vs\.? )[^\n]+|(?<=Your Signup — )[^\n]+/gm,x=>'\u0001'+(hold.push(x)-1)+'\u0002');
 return masked.replace(/Page (\d+) of (\d+)/g,'$1 / $2')
 .replace(/(\d+)(?:st|nd|rd|th) rate/gi,['$1급','Ранг $1','Rango $1'][i])
 .replace(/\bin (\d+)( min|h| days)\b/g,(_,n,u)=>[n+({' min':'분',h:'시간',' days':'일'}[u])+' 후','через '+n+({' min':' мин',h:' ч',' days':' дн.'}[u]),'en '+n+({' min':' min',h:' h',' days':' días'}[u])][i])
 .replace(/couldn't save \([^)]*\)/g,"couldn't save")
 .replace(phrases,x=>dict.get(x.toLowerCase())[i+1])
 .replace(/\u0001(\d+)\u0002/g,(_,n)=>hold[n]);
}
const fields=new Set(['content','label','description','title','placeholder','footer','text']);
export function localize(value,lang,field='content',parent={}){
 if(typeof value==='string'){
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
 const m=/^(ko|ru|es)\|(pb(?:ops)?:.+)$/.exec(i.customId||'');
 if(!m)return;
 i.customId=m[2];
 for(const name of ['reply','followUp','editReply','update','showModal']){
  if(typeof i[name]!=='function')continue;
  const original=i[name].bind(i);
  i[name]=(value,...rest)=>original(localize(value,m[1]),...rest);
 }
}
