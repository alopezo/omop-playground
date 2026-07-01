# Achilles parametrizable por schema (via variables de entorno):
#   CDM_SCHEMA (def cdm), VOCAB_SCHEMA (def vocab), RESULTS_SCHEMA (def results),
#   SOURCE_NAME (def "Eunomia GiBleed")
# Al terminar sincroniza achilles_results -> heracles_results (que es lo que
# consultan los Data Sources reports de WebAPI).
library(DatabaseConnector)
library(Achilles)

getenv <- function(k, d) { v <- Sys.getenv(k); if (nchar(v) == 0) d else v }
CDM   <- getenv("CDM_SCHEMA", "cdm")
VOCAB <- getenv("VOCAB_SCHEMA", "vocab")
RES   <- getenv("RESULTS_SCHEMA", "results")
SRC   <- getenv("SOURCE_NAME", "Eunomia GiBleed")

cd <- createConnectionDetails(
  dbms     = "postgresql",
  server   = paste0(Sys.getenv("DB_HOST"), "/", Sys.getenv("DB_NAME")),
  port     = as.integer(Sys.getenv("DB_PORT")),
  user     = Sys.getenv("DB_USER"),
  password = Sys.getenv("DB_PASS")
)

message(sprintf("Corriendo Achilles sobre %s/%s -> %s ...", CDM, VOCAB, RES))
achilles(
  connectionDetails      = cd,
  cdmDatabaseSchema      = CDM,
  vocabDatabaseSchema    = VOCAB,
  resultsDatabaseSchema  = RES,
  sourceName             = SRC,
  cdmVersion             = "5.3",
  createIndices          = TRUE,
  numThreads             = 1
)

# WebAPI consulta heracles_results (no achilles_results) para los Data Sources reports.
message(sprintf("Sincronizando %s.achilles_results -> %s.heracles_results...", RES, RES))
conn <- connect(cd)
sql <- gsub("@res", RES, "
  TRUNCATE @res.heracles_results;
  INSERT INTO @res.heracles_results
    (cohort_definition_id, analysis_id, stratum_1, stratum_2, stratum_3, stratum_4, stratum_5, count_value, last_update_time)
  SELECT 0, analysis_id, stratum_1, stratum_2, stratum_3, stratum_4, stratum_5, count_value, NOW()
  FROM @res.achilles_results;
  TRUNCATE @res.heracles_results_dist;
  INSERT INTO @res.heracles_results_dist
    (cohort_definition_id, analysis_id, stratum_1, stratum_2, stratum_3, stratum_4, stratum_5,
     count_value, min_value, max_value, avg_value, stdev_value, median_value,
     p10_value, p25_value, p75_value, p90_value, last_update_time)
  SELECT 0, analysis_id, stratum_1, stratum_2, stratum_3, stratum_4, stratum_5,
     count_value, min_value, max_value, avg_value, stdev_value, median_value,
     p10_value, p25_value, p75_value, p90_value, NOW()
  FROM @res.achilles_results_dist;
")
executeSql(conn, sql)
disconnect(conn)

message("Achilles completado.")
