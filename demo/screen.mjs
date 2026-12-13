// The build inlines src/rules.mjs. Only synthetic schedule data enters this page.
const byId = id => document.getElementById(id);
const reference = new Date('2026-12-30T12:00:00+03:00');
const dates = ['2027-01-13','2027-01-16','2027-01-07'];
const times = ['08:40','09:20','10:20','11:00','14:00','14:20'];
let en = location.hash === '#en';
let selected = 0;
const t = (ru, english) => en ? english : ru;
const put = (id, value) => { byId(id).textContent = value; };

function dial(time) {
  const marks = Array.from({length:60}, (_,i) =>
    '<path transform="rotate('+i*6+')" d="M0 -48V-'+(i%5 ? 46 : 41)+'" stroke="'+
    (i%5 ? '#5d7499' : '#c1d1ee')+'" stroke-width="'+(i%5 ? 1 : 2)+'"/>');
  if (time) {
    const [hour,minute] = time.split(':').map(Number);
    for (const [degrees,length] of [[hour*30+minute/2,24],[minute*6,36]]) {
      marks.push('<path transform="rotate('+degrees+')" d="M0 0V-'+length+
        '" stroke="#82f5ca" stroke-width="3.5" stroke-linecap="round"/>');
    }
    marks.push('<circle r="4" fill="#82f5ca"/>');
  } else marks.push('<path d="M-12 0H12" stroke="#ffcc87" stroke-width="4" stroke-linecap="round"/>');
  byId('clock').innerHTML = marks.join('');
}

function render() {
  document.documentElement.lang = en ? 'en' : 'ru';
  put('lang',t('EN','RU'));
  put('demo',t('Интерактивное демо','Interactive demo'));
  put('title',t('Как сервис выбирает талон','How the scheduler picks a slot'));
  put('subtitle',t('Выберите день или измените условия. Подходят будни с 08:00 до 14:00 по Москве.',
    'Try a different day or change the booking details. Weekdays only, 08:00–14:00 Moscow time.'));
  put('schedule',t('Расписание','Schedule'));
  put('reset',t('Сбросить','Reset'));
  put('other',t('Уже есть другой приём в 09:00','Another visit starts at 09:00'));
  put('changed',t('В форме указан платный приём','Review shows a paid visit'));
  put('decision',t('Решение','Decision'));
  put('privacy',t('Данные вымышлены. Демо не обращается в клинику и не создаёт записей.',
    'Synthetic data only. This demo cannot contact a clinic or make a booking.'));
  put('rules',t('Правила в коде ↗','View the rules ↗'));
  const day = dates[selected];
  const labels = t(['Ср, 13 янв.','Сб, 16 янв.','Чт, 7 янв.'],['Wed, Jan 13','Sat, Jan 16','Thu, Jan 7']);
  byId('days').setAttribute('aria-label',t('День приёма','Day of visit'));
  const controls = byId('days');
  labels.forEach((text,i)=>{
    const button = controls.children[i] || controls.appendChild(document.createElement('button'));
    button.textContent = text;
    button.setAttribute('aria-pressed',String(i===selected));
    button.onclick = () => {selected=i;render();};
  });
  const key = day.replaceAll('-','');
  const doctor = 'Demo';
  const [target] = openDays({success:true,data:[{dcode:42,dname:doctor,filial:6001,depname:specialty,
    freeCount:0,intervals:[{workDate:key,isAvailable:true,isFree:true}]}]});
  const intervals = times.map((time,i)=>({time,isFree:i!==0}));
  const free = freeTimes({success:true,data:[{workdates:[{[key]:[{filial:6001,dcode:42,intervals}]}]}]},target);
  const visits = byId('conflict').checked ? [{start:Date.parse(day+'T09:00:00+03:00')}] : [];
  const eligible = free.filter(time=>allowed(day,time,reference,visits));
  const pick = eligible[0];
  const paid = byId('paid').checked;
  const dd = day.slice(-2);
  const ok = pick && verifyReview(['Клиника',branch+', г. Краснодар, ул. Московская, 96',
    'Специальность',specialty,'Врач',doctor,'Тип записи',paid?'Платно':'ОМС',
    'Дата и время приема',Number(dd)+' января, '+pick],{doctor,day,time:pick});
  const closed = selected===1?t('Выходной','Weekend'):t('Каникулы','Holiday');
  byId('slots').replaceChildren(...times.map(time=>{
    let label = t('Подходит','Eligible'), state = '';
    if (!free.includes(time)) {label=t('Занято','Taken');state='off';}
    else if (!eligible.includes(time)) {
      state='off';
      label=selected!==0?closed:time>'14:00'?t('Поздно','Too late'):t('Конфликт','Conflict');
    } else if (time===pick) {
      label=ok?t('Выбрано','Selected'):t('Платно','Paid');
      state=ok?'best':'invalid';
    }
    const box=document.createElement('div');
    box.className='slot '+state;
    box.innerHTML='<b>'+time+'</b><span>'+label+'</span>';
    return box;
  }));
  document.querySelector('.result').classList.toggle('blocked',!ok);
  put('pill',ok?t('Подходит','Eligible'):t('Стоп','Blocked'));
  put('pick',ok?pick:'—');
  put('when',ok?t('13 января 2027 · ОМС','13 January 2027 · Public insurance'):
    pick?t('Изменился тип оплаты','Payment type changed'):closed);
  dial(ok ? pick : null);
  const reasoning = [
    t('Счётчик показал 0. В расписании 5 свободных мест.','The counter says 0. The schedule has 5 openings.'),
    pick?t('После проверки времени осталось '+eligible.length+' из 5.','Time filters kept '+eligible.length+' of 5 openings.'):
      selected===1?t('16 января — суббота.','January 16 falls on a Saturday.'):
      t('7 января входит в период с 31 декабря по 10 января.','January 7 falls inside the Dec 31–Jan 10 exclusion.'),
    ok?t('Первое подходящее время. В форме указано ОМС.','Earliest match. Public insurance verified.'):
      pick?t('Время подходит, но платный приём запрещён.','The time works, but the visit would cost money.'):
      t('Нет подходящих талонов на этот день.','No eligible slots on this date.')
  ];
  byId('steps').replaceChildren(...reasoning.map((line,i)=>{
    const row=document.createElement('div');
    row.innerHTML='<i>'+(i<2?i+1:ok?'✓':'×')+'</i><span>'+line+'</span>';
    return row;
  }));
}

byId('lang').onclick=()=>{en=!en;history.replaceState(null,'',en?'#en':'#ru');render();};
for (const id of ['conflict','paid']) byId(id).onchange=render;
byId('reset').onclick=()=>{
  selected=0;
  byId('conflict').checked=true;
  byId('paid').checked=false;
  render();
};
render();
