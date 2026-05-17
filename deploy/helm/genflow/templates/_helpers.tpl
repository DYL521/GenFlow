{{- /*
Common labels + name builders. Keep small — most templates inline what they need.
*/ -}}

{{- define "genflow.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "genflow.componentLabels" -}}
{{ include "genflow.labels" . }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- /* Resolve image name with registry prefix when set */ -}}
{{- define "genflow.image" -}}
{{- $reg := .Values.global.imageRegistry -}}
{{- $name := .image -}}
{{- $tag := .tag | default .Values.global.imageTag -}}
{{- if $reg -}}
{{ printf "%s/%s:%s" $reg $name $tag }}
{{- else -}}
{{ printf "%s:%s" $name $tag }}
{{- end -}}
{{- end -}}

{{- /* Decide storage backend at install time */ -}}
{{- define "genflow.storageBackend" -}}
{{- if eq .Values.storage.backend "auto" -}}
{{- if .Values.oss.accessKeyId -}}oss{{- else -}}local{{- end -}}
{{- else -}}
{{ .Values.storage.backend }}
{{- end -}}
{{- end -}}

{{- /* Mongo URI: external override, or in-cluster service */ -}}
{{- define "genflow.mongoUri" -}}
{{- if and .Values.mongo.external .Values.mongo.uri -}}
{{ .Values.mongo.uri }}
{{- else -}}
mongodb://{{ .Release.Name }}-mongo:27017
{{- end -}}
{{- end -}}

{{- /* Redis URI: external override, or in-cluster service */ -}}
{{- define "genflow.redisUri" -}}
{{- if and .Values.redis.external .Values.redis.uri -}}
{{ .Values.redis.uri }}
{{- else -}}
redis://{{ .Release.Name }}-redis:6379/0
{{- end -}}
{{- end -}}

{{- define "genflow.prefectApiUrl" -}}
http://{{ .Release.Name }}-prefect-server:{{ .Values.prefectServer.port }}/api
{{- end -}}
