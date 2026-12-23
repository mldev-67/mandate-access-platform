-- All references use the employment, not the login. A person working in
-- several companies has separate mailboxes and file permissions.
CREATE TABLE IF NOT EXISTS work_mail (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org text NOT NULL,
  sender text NOT NULL,
  recipient text NOT NULL CHECK (recipient <> sender),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created timestamptz NOT NULL DEFAULT now(),
  opened timestamptz,
  FOREIGN KEY (org,sender) REFERENCES employee(org,id),
  FOREIGN KEY (org,recipient) REFERENCES employee(org,id)
);
CREATE INDEX IF NOT EXISTS work_mail_in ON work_mail(org,recipient,created DESC);
CREATE INDEX IF NOT EXISTS work_mail_out ON work_mail(org,sender,created DESC);

CREATE TABLE IF NOT EXISTS work_file (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org text NOT NULL,
  owner text NOT NULL,
  filename text NOT NULL CHECK (length(filename) BETWEEN 1 AND 120),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 524288),
  created timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org,id),
  FOREIGN KEY (org,owner) REFERENCES employee(org,id)
);
CREATE INDEX IF NOT EXISTS work_files_owner ON work_file(org,owner,created DESC);
CREATE TABLE IF NOT EXISTS work_reader (
  org text NOT NULL,
  file_id text NOT NULL,
  reader text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,file_id,reader),
  FOREIGN KEY (org,file_id) REFERENCES work_file(org,id) ON DELETE CASCADE,
  FOREIGN KEY (org,reader) REFERENCES employee(org,id)
);
CREATE INDEX IF NOT EXISTS work_reader_files ON work_reader(org,reader);

CREATE TABLE IF NOT EXISTS work_meeting (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org text NOT NULL,
  host text NOT NULL,
  guest text NOT NULL CHECK (guest <> host),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  location text NOT NULL CHECK (length(location) BETWEEN 1 AND 120),
  starts timestamptz NOT NULL,
  ends timestamptz NOT NULL CHECK (starts < ends AND ends <= starts + interval '12 hours'),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','accepted','declined','cancelled')),
  FOREIGN KEY (org,host) REFERENCES employee(org,id),
  FOREIGN KEY (org,guest) REFERENCES employee(org,id)
);
CREATE INDEX IF NOT EXISTS work_meeting_host ON work_meeting(org,host,starts);
CREATE INDEX IF NOT EXISTS work_meeting_guest ON work_meeting(org,guest,starts);

CREATE TABLE IF NOT EXISTS work_post (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  org text NOT NULL,
  sender text NOT NULL,
  dept text, -- NULL is the company-wide channel
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org,sender) REFERENCES employee(org,id)
);
CREATE INDEX IF NOT EXISTS work_post_time ON work_post(org,dept,created DESC);
