import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowed,verifyReview,readVisit,freeTimes,openDays,branch,specialty,matchesLabel} from '../src/rules.mjs';
const now = new Date('2026-12-13T12:00:00Z');
const day = '2027-01-11';
const slot = {doctor:'Тестовый Врач',day,time:'14:00'};
test('Weekdays, holiday range and inclusive Moscow time limits',()=>{
  for (const date of ['2026-12-14','2026-12-30',day,'2027-01-15'])
    for (const t of ['08:00','13:59','14:00']) assert.equal(allowed(date,t,now),true);
  for (let i=0;i<11;i++) assert.equal(allowed(new Date(Date.UTC(2026,11,31+i)).toISOString().slice(0,10),'09:00',now),false);
  for (const date of ['2026-12-12','2026-12-19','2026-12-20','2027-02-31','invalid'])
    assert.equal(allowed(date,'11:00',now),false);
  for (const t of ['07:59','14:01','08:75','14:30','09:00junk']) assert.equal(allowed(day,t,now),false);
  assert.equal(allowed(day,'09:00',new Date(day+'T06:00:00Z')),false);
});
test('Existing visits and collision guard',()=>{
  const visit = readVisit({date:'11.01.2027, ПН, 09:00, каб. 0',name:specialty,place:'г. Краснодар, ул. Московская, д. 96'});
  assert.equal(visit.target,true);
  assert.equal(allowed(day,'09:40',now,[visit]),false);
  assert.equal(allowed(day,'10:00',now,[visit]),true);
  assert.throws(()=>readVisit({date:'?',name:'?',place:'?'}));
});
test('Review must match address, branch, specialty, doctor, payment and start time',()=>{
  const correct=['Клиника',branch+', г. Краснодар, ул. Московская, 96','Специальность',specialty,'Врач',slot.doctor,'Тип записи','ОМС','Дата и время приема','11 января, 14:00'];
  assert.equal(verifyReview(correct,slot),true);
  for (const [i,v] of [[1,correct[1]+'а'],[1,correct[1]+'0'],[1,correct[1].replace('Краснодар','Другой')],[3,'Другой'],[5,'Другой'],[7,'Платно'],[7,'ДМС'],[9,'11 февраля, 14:00'],[9,'11 января, 14:01']])
    assert.equal(verifyReview(correct.with(i,v),slot),false);
  assert.equal(matchesLabel('11 янв.',day),true);
});
test('Zero freeCount must not discard an available date. Verify exact doctor and slots',()=>{
  const row={filial:6001,depname:specialty,dname:slot.doctor,dcode:42,freeCount:0,intervals:[
    {workDate:'20270111',isAvailable:true,isFree:true},{workDate:'20270112',isAvailable:false,isFree:true}]};
  const days=openDays({success:true,data:[row]});
  assert.equal(days.length,1);
  assert.equal(days[0].day,day);
  assert.throws(()=>openDays({success:true,data:[{...row,filial:999}]}));
  const intervals = [{time:'08:00-08:20',isFree:false},{time:'14:00-14:20',isFree:true}];
  const response={success:true,data:[{workdates:[{'20270111':[{filial:6001,dcode:42,intervals}]}]}]};
  assert.deepEqual(freeTimes(response,days[0]),['14:00']);
  assert.deepEqual(freeTimes(response,{...days[0],code:'43'}),[]);
});
