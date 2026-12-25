-- A department belongs to one employer. A manager can be selected only from
-- that employer, and a department never grants a user the manager role.
CREATE TABLE IF NOT EXISTS department (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org,
    name text NOT NULL CHECK (btrim(name) <> ''),
    parent text,
    manager text,
    UNIQUE (org,id),
    UNIQUE (org,name),
    FOREIGN KEY (org,parent) REFERENCES department(org,id),
    FOREIGN KEY (org,manager) REFERENCES employee(org,id),
    CHECK (id IS DISTINCT FROM parent)
);

-- Department disband history (item 10). Never delete disbanded units.
ALTER TABLE department ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE department DROP CONSTRAINT IF EXISTS department_status_check;
ALTER TABLE department ADD CONSTRAINT department_status_check
    CHECK (status IN ('active','disbanded'));
ALTER TABLE department ADD COLUMN IF NOT EXISTS disbanded_at timestamptz;
ALTER TABLE department ADD COLUMN IF NOT EXISTS disband_order_no text;
ALTER TABLE department ADD COLUMN IF NOT EXISTS disband_date date;
ALTER TABLE department ADD COLUMN IF NOT EXISTS disband_order_doc text;
ALTER TABLE department ADD COLUMN IF NOT EXISTS disband_note text;

DO $$
BEGIN
IF NOT EXISTS (SELECT FROM seed WHERE version=3) AND EXISTS (SELECT FROM org WHERE id='10000000-0000-4000-8000-000000000001') THEN
    -- Do not overwrite any previously allocated account or appointment.
    INSERT INTO employee(id,org,login,name,number,job,dept,role,inn,snils)
    SELECT a.login,o.id,a.login,fio,'ДЕМО-05'||n,job,dept,role,'7000000005'||n,'000000005'||n
      FROM (VALUES
        ('10','Максим Власов','Системный администратор','Инфраструктура','sysadmin'),
        ('11','Виктория Данилова','Администратор баз данных','Инфраструктура','dba'),
        ('12','Антон Крылов','Начальник отдела закупок','Закупки','manager')
      ) AS staff(n,fio,job,dept,role)
      JOIN account a ON a.login='staff'||n
      JOIN org o ON o.id='10000000-0000-4000-8000-000000000001'
     WHERE NOT EXISTS (SELECT FROM employee e WHERE e.login=a.login)
    ON CONFLICT DO NOTHING;

    INSERT INTO department(org,name)
    SELECT DISTINCT org,dept FROM employee ON CONFLICT DO NOTHING;
    UPDATE department d SET parent=r.id FROM department r
     WHERE r.org=d.org AND r.name='Руководство' AND d.id<>r.id;
    UPDATE department d SET manager=m.id FROM employed m
     WHERE m.org=d.org AND m.role='manager' AND m.login='staff12'
       AND d.name='Закупки' AND d.name=m.dept;

    -- Keep the visible department name compatible with existing employee cards.
    ALTER TABLE employee ADD CONSTRAINT employee_department
        FOREIGN KEY(org,dept) REFERENCES department(org,name) ON UPDATE CASCADE;
    INSERT INTO seed VALUES(3);
END IF;
END $$;

ALTER TABLE request ADD COLUMN IF NOT EXISTS manager text REFERENCES account(login);
CREATE TABLE IF NOT EXISTS employee_transfer (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    org text NOT NULL REFERENCES org,
    person text NOT NULL,
    previous_department text NOT NULL,
    next_department text NOT NULL,
    previous_job text NOT NULL,
    next_job text NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL REFERENCES account(login),
    created timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY(org,person) REFERENCES employee(org,id)
);

-- Pick the closest eligible supervisor. In Meridian, direct manager_id takes
-- precedence; in the small stand, fall back to the department tree manager.
CREATE OR REPLACE VIEW employee_supervisor AS
WITH RECURSIVE tree AS (
    SELECT org,id AS unit,id,parent,manager,0 AS depth,ARRAY[id] AS visited
      FROM department
    UNION ALL
    SELECT d.org,t.unit,d.id,d.parent,d.manager,t.depth+1,t.visited||d.id
      FROM tree t JOIN department d ON d.org=t.org AND d.id=t.parent
     WHERE NOT d.id=ANY(t.visited)
), direct AS (
    SELECT e.org,e.id AS person,m.id AS supervisor,m.login AS supervisor_login,0 AS prio
      FROM employed e
      JOIN employed m ON m.org=e.org AND m.id=e.manager_id
     WHERE m.login IS NOT NULL AND (m.login IS DISTINCT FROM e.login)
), dept_sup AS (
    SELECT DISTINCT ON(e.org,e.id)
           e.org,e.id AS person,m.id AS supervisor,m.login AS supervisor_login,1 AS prio
      FROM employed e
      JOIN department d ON d.org=e.org AND d.name=e.dept
      JOIN tree t ON t.org=d.org AND t.unit=d.id
      JOIN employed m ON m.org=t.org AND m.id=t.manager AND m.role='manager'
     WHERE m.login IS NOT NULL AND (m.login IS DISTINCT FROM e.login)
     ORDER BY e.org,e.id,t.depth
)
SELECT DISTINCT ON(org,person) org,person,supervisor,supervisor_login
  FROM (SELECT * FROM direct UNION ALL SELECT * FROM dept_sup) s
 ORDER BY org,person,prio;


-- Pending access requests created before departments were introduced also
-- require the current supervisor. Do not disturb grants or closed requests.
UPDATE request r SET status='manager',manager=NULL,director=NULL,security=NULL
  FROM employee_supervisor s
 WHERE s.org=r.org AND s.person=r.person AND r.status IN ('director','security')
   AND r.manager IS DISTINCT FROM s.supervisor_login;
