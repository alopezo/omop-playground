-- Índice de soporte para la búsqueda de conceptos por multi-prefix (webapp/api /api/concepts):
-- cada palabra escrita debe ser prefijo de alguna palabra del nombre del concepto, en cualquier
-- orden (como Snowstorm/SNOMED). Sin este índice GIN, la búsqueda hace un seq scan sobre las
-- ~3.8M filas de vocab.concept (~3s por búsqueda) en vez de sub-milisegundo.
CREATE INDEX IF NOT EXISTS idx_concept_name_tsv ON vocab.concept USING GIN (to_tsvector('simple', concept_name));

-- Mismo criterio pero sobre CONCEPT_SYNONYM: la búsqueda también matchea sinónimos (~2M filas),
-- mostrando siempre el concept_name del concepto dueño — nunca el texto del sinónimo.
CREATE INDEX IF NOT EXISTS idx_concept_synonym_name_tsv ON vocab.concept_synonym USING GIN (to_tsvector('simple', concept_synonym_name));
