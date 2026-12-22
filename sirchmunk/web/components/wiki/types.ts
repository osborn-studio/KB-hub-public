export type WikiSection = { path: string[]; evidence_count: number };

export type WikiDocument = {
  document_id: string;
  page_id: string;
  file_id: string;
  title: string;
  path: string;
  source_version: string;
  uploaded_at: number;
  status: string;
  revision: number;
  sections: WikiSection[];
  topic_ids: string[];
  evidence_count: number;
};

export type WikiTopic = {
  page_id: string;
  title: string;
  status: string;
  revision: number;
  conflict_count: number;
  document_count: number;
  evidence_count: number;
};

export type WikiEdge = { source: string; target: string; evidence_count: number };

export type WikiStructure = {
  collection: string;
  folders: string[];
  documents: WikiDocument[];
  topics: WikiTopic[];
  edges: WikiEdge[];
};
