# Estudio comparativo con CohortMethod (HADES). Parametrizable por variables de entorno:
#   CDM_SCHEMA (def cdm), RESULTS_SCHEMA (def results)
#   TARGET_ID, COMPARATOR_ID, OUTCOME_ID (def 3,4,5 = GiBleed celecoxib/diclofenac/GIbleed)
#   EXCLUDE_IDS (def "1118084,1124300")  -- conceptos a excluir de covariables
#   RISK_END (def 0), RISK_END_ANCHOR (def "cohort end")  -- ventana de riesgo
#
# Estima el Hazard Ratio ajustado via propensity score matching + Cox.
library(CohortMethod)
library(DatabaseConnector)

getenv <- function(k, d) { v <- Sys.getenv(k); if (nchar(v) == 0) d else v }

CDM   <- getenv("CDM_SCHEMA", "cdm")
RES   <- getenv("RESULTS_SCHEMA", "results")
TARGET     <- as.integer(getenv("TARGET_ID", "3"))
COMPARATOR <- as.integer(getenv("COMPARATOR_ID", "4"))
OUTCOME    <- as.integer(getenv("OUTCOME_ID", "5"))
EXCLUDE    <- as.integer(strsplit(getenv("EXCLUDE_IDS", "1118084,1124300"), ",")[[1]])
RISK_END        <- as.integer(getenv("RISK_END", "0"))
RISK_END_ANCHOR <- getenv("RISK_END_ANCHOR", "cohort end")

cd <- createConnectionDetails(
  dbms = "postgresql",
  server = paste0(Sys.getenv("DB_HOST"), "/", Sys.getenv("DB_NAME")),
  port = as.integer(Sys.getenv("DB_PORT")),
  user = Sys.getenv("DB_USER"), password = Sys.getenv("DB_PASS")
)

message(sprintf(">> Estudio: target=%d comparator=%d outcome=%d  (cdm=%s, results=%s)",
                TARGET, COMPARATOR, OUTCOME, CDM, RES))

covSettings <- FeatureExtraction::createDefaultCovariateSettings(
  excludedCovariateConceptIds = EXCLUDE, addDescendantsToExclude = TRUE)

cmData <- getDbCohortMethodData(
  connectionDetails = cd, cdmDatabaseSchema = CDM,
  targetId = TARGET, comparatorId = COMPARATOR, outcomeIds = OUTCOME,
  exposureDatabaseSchema = RES, exposureTable = "cohort",
  outcomeDatabaseSchema  = RES, outcomeTable  = "cohort",
  cdmVersion = "5", covariateSettings = covSettings)
print(summary(cmData))

studyPop <- createStudyPopulation(
  cohortMethodData = cmData, outcomeId = OUTCOME,
  firstExposureOnly = FALSE, washoutPeriod = 0,
  removeDuplicateSubjects = "remove all", removeSubjectsWithPriorOutcome = TRUE,
  minDaysAtRisk = 1,
  riskWindowStart = 0, startAnchor = "cohort start",
  riskWindowEnd = RISK_END, endAnchor = RISK_END_ANCHOR)
message(sprintf("   Poblacion de estudio: %d sujetos", nrow(studyPop)))

message(">> Propensity score (Cyclops, LASSO)...")
ps <- createPs(cohortMethodData = cmData, population = studyPop)
message(sprintf("   AUC del PS: %.3f", computePsAuc(ps)))

matched <- matchOnPs(ps, caliper = 0.2, caliperScale = "standardized logit", maxRatio = 1)
message(sprintf("   Tras matching 1:1: %d sujetos", nrow(matched)))

om <- fitOutcomeModel(population = matched, modelType = "cox")
res <- om$outcomeModelTreatmentEstimate
cat("\n================= RESULTADO AJUSTADO =================\n")
cat(sprintf("Hazard Ratio (target vs comparator): %.3f  IC95%% [%.3f, %.3f]\n",
            exp(res$logRr), exp(res$logLb95), exp(res$logUb95)))
cat("======================================================\n")
