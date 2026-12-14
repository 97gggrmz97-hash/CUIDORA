import {createClinicalApi} from '../modules/ai/api-handler.mjs';
import {createProductionClinicalService} from '../modules/ai/clinical-service.mjs';
// Fail closed if clinical Firebase or Anthropic configuration is unavailable.
export default createClinicalApi({loadService:()=>createProductionClinicalService()});
