# CUIDORA — Integração Claude + prontuário clínico (homologação)

## Componentes

- `api/clinical-ai.js`: API protegida com Firebase ID token verificado no servidor, sem CORS e sem fallback de dados clínicos.
- `modules/ai/clinical-engine.mjs`: quatro motores (plano terapêutico, próxima sessão, domicílio, evolução), fonte dos registros, rascunho obrigatório.
- `modules/ai/clinical-store.mjs`: integração Firestore por clínica/paciente, permissões de profissionais, resumo mínimo separado da nota íntegra, auditoria e cotas diárias.
- `modules/ai/review.mjs`: aprovação/edição/descarte, transação Firestore, controle de versão e prontuário definitivo apenas após aprovação.
- `profissional.html`: interface de homologação para login e revisão. Não usar dados reais sem validação clínica, jurídica e de segurança.

## Configuração obrigatória no ambiente de hospedagem

Todas as variáveis são **segredos exclusivamente server-side**; nunca colocá-las no GitHub nem em HTML.

- `ANTHROPIC_API_KEY` ou `CLAUDE_API_KEY`: chave Anthropic válida.
- `ANTHROPIC_MODEL` ou `CLAUDE_MODEL`: identificador do modelo habilitado na conta.
- `FIREBASE_CLINICAL_SERVICE_ACCOUNT_JSON`: JSON completo de uma conta de serviço específica para acesso clínico ao projeto Firebase `cuidora-99c77`. **Não reutilizar conta de leitura de backup.**

Sem a credencial Firebase, o serviço falha fechado (HTTP 503). Sem a chave ou modelo Claude, somente a geração de IA fica indisponível; autenticação, cadastro, prontuário e revisão autorizada continuam independentes. Nenhuma cota de IA é consumida nesse caso.

## Identidade e caminhos

- Firebase Authentication usa custom claims `cuidora_tenant_id` e `cuidora_role` com `professional` ou `clinic_admin`.
- Uma conta deve possuir também o documento `tenants/{tenantId}/staff/{uid}` com `active: true` e o mesmo `role` da claim. O profissional só acessa pacientes explicitamente vinculados em `professionalUids`.
- Pacientes: `tenants/{tenantId}/patients/{patientId}`. Evoluções finalizadas: subcoleção `records`. Rascunhos: subcoleção `aiDrafts`. Auditoria: `tenants/{tenantId}/audit`. Cotas: `tenants/{tenantId}/aiUsage`.
- `aiEnabled` é falso no cadastro; somente o administrador pode ativar mediante `authorizationReference` documentada. Antes de usar informações reais, realizar avaliação das bases legais, avisos de privacidade, contratos de tratamento, controles de acesso, retenção e eliminação.
- As regras Firestore atuais bloqueiam todo acesso cliente às coleções clínicas. Apenas o backend autenticado usa o Admin SDK com escopo checado no servidor.

## Privacidade

A IA **nunca recebe o campo `text` original do prontuário**. O profissional informa separadamente `aiSummary` com conteúdo mínimo, revisado e sem identificadores; a API também mascara padrões comuns de CPF, telefone e e-mail. Isso não garante anonimização de todo texto livre. Não incluir nome, endereço, dados de contato ou identificadores no resumo enviado. Somente registros `finalized` são utilizados. A Claude não pode finalizar o prontuário autonomamente.

## Homologação

Executar `npm test` e validar transações, credenciais, revisão, isolamento entre clínicas e pacientes, restauração, auditoria e respostas reais da Claude com dados fictícios. O pipeline local cobre os fluxos simulados e não substitui os testes na infraestrutura real. **Não liberar prontuários verdadeiros até testes de ponta a ponta e revisão LGPD.**
