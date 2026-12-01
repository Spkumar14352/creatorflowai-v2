export type YoutubeMetadata={title:string;description:string;tags:string[];category:string;
  privacy:'private'|'unlisted'|'public';madeForKids:boolean;synthetic:boolean}

export const privacyLabels={private:'Private',unlisted:'Unlisted',public:'Public'}
export const publishingStates:Record<string,string>={
  draft:'Draft',scheduled:'Scheduled',validating:'Validating',uploading:'Uploading',processing:'Processing',
  private_confirmed:'Private upload confirmed',published:'Published',failed:'Failed',cancelled:'Cancelled',
  reconciliation_required:'Needs reconciliation',blocked_by_approval:'Blocked by approval',blocked_by_authentication:'Blocked by connection',
}
