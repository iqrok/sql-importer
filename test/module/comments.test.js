const fs = require('fs');
const os = require('os');
const path = require('path');
const { SQLImporter, SQLCompare } = require('../..');

describe('SQL comments', () => {
	const sql = [
		'/* ignored: CREATE TABLE other (x INT);',
		'CREATE TABLE hidden (id INT);',
		'INSERT INTO items VALUES (1); */',
		'CREATE/* schema */TABLE items (id INT);',
		'INSERT INTO items VALUES (2); -- trailing comment',
		'INSERT INTO items VALUES (3);',
	].join('\n');

	test('skips whole statements inside a block in both input modes', async() => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sql-'));
		const file = path.join(dir, 'input.sql');
		try {
			fs.writeFileSync(file, sql);
			const importer = new SQLImporter();
			const parsed = await importer.sql(sql).parse();
			expect(Object.keys(parsed.queries.table)).toEqual(['items']);
			expect(parsed.queries.insert.items).toEqual([
				'INSERT INTO items VALUES (2)',
				'INSERT INTO items VALUES (3)',
			]);
			expect(await importer.read(file).parse()).toEqual(parsed);

			const compare = new SQLCompare();
			const tables = await compare.fromString(sql);
			expect(Object.keys(tables)).toEqual(['items']);
			expect(await compare.fromFile(file)).toEqual(tables);
		} finally {
			if (fs.existsSync(file)) fs.unlinkSync(file);
			fs.rmdirSync(dir);
		}
	});

	test('preserves quoted markers and semicolons', async() => {
		const query = "INSERT INTO items VALUES ('a''/*;*/', \"-- b\", 'c\\'#d', `x/*y*/`)";
		const { queries } = await new SQLImporter().sql(query + ';').parse();
		expect(queries.insert.items).toEqual([query]);
	});

	test('ignores line comments but keeps subtraction and special comments', async() => {
		const query = 'INSERT INTO items VALUES (1--2) /*+ hint */';
		const input = '# skip /*\r\n-- skip /*\n' + query + '; /*!40101 SET @a=1 */; /*M! SET @b=2 */;';
		const { queries } = await new SQLImporter().sql(input).parse();
		expect(queries.insert.items).toEqual([query]);
		expect(queries.misc).toContain('/*!40101 SET @a=1 */');
		expect(queries.misc).toContain('/*M! SET @b=2 */');
	});

	test('skips routine declarations inside block comments', async() => {
		const sql = '/*\nDELIMITER $\nCREATE PROCEDURE hidden() SELECT 1;$\nDELIMITER ;\n*/';
		const { queries } = await new SQLImporter({}).sql(sql).parse();
		expect(queries.procedures).toHaveLength(0);
	});

	test('does not let an unfinished comment expose later statements', async() => {
		const { queries } = await new SQLImporter().sql('/* skip; INSERT INTO items VALUES (4);').parse();
		expect(queries.insert.items).toBeUndefined();
	});
});
