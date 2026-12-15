import {createClinicalApi} from '../modules/ai/api-handler.mjs';
import {createProductionClinicalService} from '../modules/ai/clinical-service.mjs';
// Fail closed if clinical Firebase or Anthropic configuration is unavailable.
export default createClinicalApi({loadService:()=>{if(process.env.VERCEL_ENV==='production'&&process.env.CUIDORA_CLINICAL_RELEASE!=='validated')throw Error('Clinical release not validated');return createProductionClinicalService()}});
