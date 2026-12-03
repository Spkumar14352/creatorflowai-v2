# Factory AI execution

From an episode, open **Script and storyboard execution → Open episode text execution**. Use a project conversation belonging to that episode. Choose a script request, review the exact prompt and provider settings, and authorize submission. Results appear in the episode with the existing request ID, execution state, model and linked draft. Use **Approve script revision** before selecting a script for a storyboard request. The authorized storyboard request includes the selected approved script. Its returned content can be corrected in the scene JSON editor and saved as a normal unapproved storyboard. Use Storyboard Editor for exact review before selecting scene outputs.

| Agent | Implemented authority and evidence |
| --- | --- |
| Scriptwriter | Existing managed OpenAI and separately configured OpenAI BYOK or Ollama. The local-worker protocol is fixture-tested using an existing job ID and completed production plan. Manual script authoring remains available. |
| Storyboard | Existing text execution. Requires the selected approved script hash. Fixture verifies a valid draft, rejects a malformed result, and saves an ordinary editable storyboard. Exact storyboard approval is a separate action. |
| Scene generation | Existing reviewed-scene service and provider offers. The episode displays the existing job and can attach its verified output only when job, project, storyboard, scene and result match. Generation offer selection and authorization stay in the reviewed-scene studio. |
| Narration | Existing Audio Studio requests and verified WAV uploads. A completed audio narration job can be attached to the exact output. Provider choice and authorization stay in Audio Studio. |
| Rendering | Existing render worker claims the approved plan. The local integration executes the same FFmpeg composition functions with real bytes. |
| SEO and Thumbnail | Pin existing saved Research Studio SEO. Scene rendering extracts and verifies a real JPEG, with separate exact review in Approval Center. Branded creative editing stays in Thumbnail Studio. |

Factory text execution requires the explicit staging workspace gate. Managed OpenAI also requires an active approved workflow for that project with a positive budget and a current verified offer. The default zero-credit draft cannot authorize managed spending. BYOK can incur provider-side charges and requires the existing credential and model gates. Local Ollama needs a scoped registered worker and a ready model. Staging operator access, live provider credentials and spent-credit acceptance are pending. Reconciliation remains in the existing execution service. A retry of the same request ID does not create a second provider request.
