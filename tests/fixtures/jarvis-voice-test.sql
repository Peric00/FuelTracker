-- Fixture for a newly created, empty D1 voice test database.
CREATE TABLE Groups (
    Id TEXT PRIMARY KEY, Name TEXT NOT NULL, JoinCode TEXT NOT NULL UNIQUE, CreatedAt TEXT NOT NULL
);
CREATE TABLE Members (
    Id TEXT PRIMARY KEY, GroupId TEXT NOT NULL, Name TEXT NOT NULL, CreatedAt TEXT NOT NULL,
    TokenHash TEXT NOT NULL UNIQUE
);
CREATE TABLE Cars (
    Id TEXT PRIMARY KEY, GroupId TEXT NOT NULL, Name TEXT NOT NULL, RegistrationNumber TEXT,
    FuelType TEXT, CreatedAt TEXT NOT NULL
);
CREATE TABLE FuelEntries (
    Id TEXT PRIMARY KEY, GroupId TEXT NOT NULL, CarId TEXT NOT NULL, CarName TEXT,
    MemberId TEXT NOT NULL, Liters REAL NOT NULL, TotalCost REAL NOT NULL,
    Date TEXT NOT NULL, CreatedAt TEXT NOT NULL
);

INSERT INTO Groups VALUES ('9b431496-95a7-4c30-83c2-f3426cba2806', 'JARVIS rosttest', '__JOIN__', '__NOW__');
INSERT INTO Members VALUES (
    '354240f5-3bf8-40f6-86cf-9356e47379f6', '9b431496-95a7-4c30-83c2-f3426cba2806',
    'JARVIS testmedlem', '__NOW__', '__MEMBER_HASH__'
);
INSERT INTO Cars VALUES
    ('02bebd61-5f67-4ea0-aaa7-88382cc553a6', '9b431496-95a7-4c30-83c2-f3426cba2806',
        'Testvolvon', 'TESTV1', 'Bensin', '__NOW__'),
    ('709130c9-1a57-4de8-b000-14425a9ea657', '9b431496-95a7-4c30-83c2-f3426cba2806',
        'Testsaaben', 'TESTS2', 'Bensin', '__NOW__');
INSERT INTO FuelEntries VALUES
    ('140c8259-5d70-40df-a1b3-12fd1b4d1f8b', '9b431496-95a7-4c30-83c2-f3426cba2806',
        '02bebd61-5f67-4ea0-aaa7-88382cc553a6', 'Testvolvon', '354240f5-3bf8-40f6-86cf-9356e47379f6',
        40, 720, '__DATE__', '__EARLIER__'),
    ('de7acb78-86a9-411f-87eb-5a0bb4f717bb', '9b431496-95a7-4c30-83c2-f3426cba2806',
        '709130c9-1a57-4de8-b000-14425a9ea657', 'Testsaaben', '354240f5-3bf8-40f6-86cf-9356e47379f6',
        25, 500, '__DATE__', '__NOW__');
