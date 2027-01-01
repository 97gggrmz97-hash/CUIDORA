# CUIDORA — módulos 5, 6 e 7

O código opera no workspace profissional autenticado, vinculado à clínica, e não utiliza pacientes demo para fluxos reais. A implantação clínica exige as duas travas existentes, verificação de regras efetivamente implantadas e MFA TOTP em produção. Nunca ativar as travas antes de revisar as evidências de segurança. Os testes e o emulador utilizam exclusivamente dados fictícios.

## Financeiro
- Conta de recebimento individual, integração Checkout Pro Orders (BRL), chave idempotente, validação de valor, vendedor e external_reference.
- Webhook em /api/finance-reconcile, tópico order, segredo de assinatura da própria aplicação Mercado Pago. O servidor confere a ordem na API oficial; não confia no status enviado ao webhook.
- Reconciliador diário autenticado com CRON_SECRET; acompanha ordens pendentes e verifica estornos por janela de até 180 dias, em lotes limitados. O painel oferece conferência manual. A data registrada automaticamente é a confirmação no sistema; a data fiscal do recebimento deve ser conferida no provedor.
- Relatório consolidado com autorização explícita e revogável de cada profissional da mesma clínica, somente totais. Recepção não acessa prontuários nem totais sem autorização.
- Registro de emissão/cancelamento de Receita Saúde ou NFS-e JÁ efetuados no canal oficial. O comprovante interno não é documento fiscal. Não há emissão automática oficial, pois requer integração e credenciamento próprios.
- Para pagamento online, cada profissional conecta sua conta e configura o webhook no painel; validar pagamento, estorno e conciliação num ambiente autorizado (não usar pacientes reais nos testes).

## Fonoaudiologia
Formulários estruturados de medidas e observações por especialidade, sem classificação diagnóstica automática. Avaliações e exames mantêm registros definitivos, data, autoria e histórico; os rascunhos têm controle de versão. Resultados, limites, metodologia e interpretação cabem ao profissional.

ABFW: licença/edição atestadas por profissional, imagens privadas já autorizadas e importação de material licenciado, registro por estímulo, fonologia nomeação/imitação e vocabulário, sínteses descritivas e histórico. Não reproduzir material sem licença; sem figura, utilizar o instrumento original licenciado. Não inferir classificação por normas não verificadas. Avaliação semântica, pragmática e fluência pode ser registrada em protocolos próprios/licenciados; não equivale à reprodução integral dos subtestes comerciais.

Protocolos personalizados: versão imutável da biblioteca individual; campos validados (texto, número, escolha, booleano), rascunho protegido, interpretação, confirmação e registro histórico. Para revisão de instrumento, criar nova versão.

## Planejamento e IA
Planejamento terapêutico, próxima sessão, mensal, domiciliar e evolução: elaboração manual sempre disponível no ambiente clínico aprovado; Claude opcional, rascunho obrigatório, revisão/edição/aprovação profissional registra versão definitiva. Atividades domiciliares podem ser publicadas separadamente no portal somente para destinatário autorizado após confirmação.

À parte das travas clínicas, integração real requer CUIDORA_AI_REAL_ENABLED e CUIDORA_AI_PRIVACY_REVIEWED, credencial e modelo da Anthropic. Antes de habilitar, confirmar contrato, retenção, localização/processamento, segurança e base aplicável ao tratamento; nenhuma configuração constitui comprovação automática. O profissional documenta autorização individual e pode revogá-la. Somente resumos explicitamente redigidos e desidentificados pelo profissional, vinculados a registros finalizados, são transmitidos, com aliases locais. Nunca enviar prontuário integral, nome, CPF, contatos ou identificadores internos. Revisão profissional obrigatória. Não é diagnóstico automático. A quota diária por paciente e a chave de operação impedem solicitações repetidas.

Testes: npm test; CI usa emuladores descartáveis de Auth/Firestore. As credenciais de serviço, armazenamento protegido, MFA real, contrato de IA e a conta do provedor devem ser verificadas separadamente. A produção não é liberada enquanto as travas falharem.
