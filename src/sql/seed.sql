DO $$ BEGIN
IF NOT EXISTS (SELECT FROM seed WHERE version=1) THEN
INSERT INTO org(id,title,city) VALUES
('10000000-0000-4000-8000-000000000001','Север','Томск'),
('10000000-0000-4000-8000-000000000002','Север Логистика','Новосибирск'),
('10000000-0000-4000-8000-000000000003','Север Снабжение','Кемерово');

INSERT INTO employee(id,org,login,name,number,job,dept,role,inn,snils,cert,can_sign)
SELECT login||n, org.id,login,fio,'ДЕМО-'||lpad(num::text,4,'0'),job,dept,r,
 '70000000'||lpad(num::text,4,'0'),'0000000'||lpad(num::text,4,'0'),current_date+days,sign
FROM (VALUES
 ('anna',1,'Анна Ветрова',148,'Менеджер по закупкам','Закупки','employee',12,true),
 ('maria',1,'Мария Ким',152,'Юрисконсульт','Юридический отдел','employee',147,true),
 ('mikhail',1,'Михаил Антонов',1,'Генеральный директор','Руководство','director',199,false),
 ('pavel',2,'Павел Юдин',217,'Начальник склада','Склад Н-2','warehouse',125,false),
 ('olga',2,'Ольга Громова',2,'Директор','Руководство','director',63,false),
 ('ilya',3,'Илья Серов',3,'Директор','Руководство','director',90,false),
 ('vera',3,'Вера Бажина',303,'Специалист по приёмке','Склад','receiver',50,false),
 ('lidia',3,'Лидия Орлова',32,'Главный бухгалтер','Бухгалтерия','accountant',203,false),
 ('ivan',1,'Иван Титов',234,'Специалист','Снабжение','employee',9,false),
 ('ivan',3,'Иван Титов',234,'Менеджер','Снабжение','employee',9,false)
) AS t(login,n,fio,num,job,dept,r,days,sign) JOIN org ON right(org.id,1)=n::text;
INSERT INTO employee(id,org,login,name,number,job,dept,role,inn,snils,cert)
SELECT login||right(org.id,1),org.id,login,fio,'ДЕМО-'||num,job,job,r,'70000000'||num,'0000000'||num,current_date+150
FROM (VALUES
 ('irina','Ирина Соколова','0401','Отдел кадров','hr'),('denis','Денис Лебедев','0402','Служба ИБ','security'),
 ('auditor','Алексей Смирнов','0403','Аудит','audit'),('support','Олег Миронов','0404','Поддержка','it')
) AS t(login,fio,num,job,r) CROSS JOIN org;
INSERT INTO power(id,org,person,scope,until_date,status,xml,receipt)
SELECT 'МЧД-'||num,org,id,'Договоры поставки',current_date+days,st,
 format('<Power id="МЧД-%s" company="%s" holder="%s" until="%s" demo="true"><Scope>Договоры поставки</Scope></Power>',num,org,name,current_date+days),
 CASE WHEN st='active' THEN 'Квитанция № '||num END
FROM (VALUES ('anna1',2048,'active',29),('maria1',2051,'draft',100),('pavel2',2049,'active',83),('lidia3',2050,'active',172)) v(emp,num,st,days)
JOIN employee ON id=emp;
INSERT INTO seal(id,org,label,person) SELECT code,org,title,id FROM
(VALUES ('ПЧ-017','Отдел закупок','anna1'),('ШТ-021','Склад Н-2','pavel2'),('ПЧ-001','Бухгалтерия','lidia3')) s(code,title,holder) JOIN employee ON id=holder;
INSERT INTO seal(id,org,label) SELECT 'ПЧ-0'||right(id,1)||'0',id,'Канцелярия' FROM org;
INSERT INTO act(org,seal,person,kind,actor) SELECT org,id,person,'Выдача','irina' FROM seal WHERE person IS NOT NULL;
INSERT INTO shipment(id) VALUES ('ПОСТ-001');
INSERT INTO seed VALUES(1);
INSERT INTO employee(id,org,login,name,number,job,dept,role,inn,snils)
SELECT username,o.id,username,fio,'ДЕМО-0410','Юрист','Правовой отдел','legal','70000000041'||n,'0000000041'||n
FROM (VALUES ('lawyer','Елена Белова','1'),('lawyer2','Олег Васильев','2'),('lawyer3','Ирина Одинцова','3')) l(username,fio,n)
JOIN org o ON right(o.id,1)=n;
INSERT INTO mandate_request(org,person,scope,reason,until_date,stage,counsel,revision,power)
SELECT org,person,scope,'Поставка № 18',until_date,'xml','lawyer',2,id FROM power WHERE id='МЧД-2051';

END IF;
IF NOT EXISTS (SELECT FROM seed WHERE version=2) THEN
INSERT INTO elma_document(org,kind,title,body,author,reviewer)
SELECT e.org, d.kind, d.title, d.body, e.id, d.reviewer
FROM employee e CROSS JOIN (VALUES
 ('contract','Договор поставки № 18','Поставка 32 палет комплектующих со склада Н-2 в Кемерово.',NULL),
 ('approval','Заявка на закупку № 81','Приобретение упаковочных материалов для отдела закупок. Проверьте перечень и объём поставки в 40 коробок.','anna1')
) d(kind,title,body,reviewer)
WHERE e.id='maria1'
ON CONFLICT DO NOTHING;
INSERT INTO seed VALUES(2) ON CONFLICT DO NOTHING;
END IF;
END $$;

INSERT INTO notice_contact(person, mailbox, verified_at)
 SELECT id, 'personal.' || login || '@example.test', now()
 FROM employee WHERE id IN ('anna1','maria1')
 ON CONFLICT DO NOTHING;

-- Explicit org flags replacing hardcoded city/UUID-suffix checks.
UPDATE org SET has_warehouse = true WHERE id = '10000000-0000-4000-8000-000000000002';
UPDATE org SET can_finish_shipment = true WHERE id = '10000000-0000-4000-8000-000000000003';
UPDATE org SET code = CASE id
  WHEN '10000000-0000-4000-8000-000000000001' THEN 'ТОМ'
  WHEN '10000000-0000-4000-8000-000000000002' THEN 'НСК'
  WHEN '10000000-0000-4000-8000-000000000003' THEN 'КЕМ'
  ELSE code END
WHERE code IS NULL AND id IN (
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003'
);
UPDATE employee e SET city = o.city FROM org o WHERE e.org = o.id AND e.city IS NULL;
