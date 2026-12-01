package server

import (
	"encoding/json"
	"strings"
)

// Access operations describe configured protocols, not authorization or upstream health.
// Keep the projection separate from persistence and preserve unknown pricing fields.
type modelAccessView struct {
	modelPricingView
	Operations []string
}

func (view modelAccessView) MarshalJSON() ([]byte, error) {
	encoded, err := view.modelPricingView.MarshalJSON()
	if err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(encoded, &fields); err != nil {
		return nil, err
	}
	fields["access_operations"], err = json.Marshal(view.Operations)
	if err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

func (s *Server) modelAccessViews(models []Model) []modelAccessView {
	views := make([]modelAccessView, 0, len(models))
	routes := s.store.ListRoutes()
	inventory := s.store.ListProviderModels()
	for _, model := range models {
		operations := map[string]bool{}
		if model.Status == StatusActive && model.Metadata["call_support"] != "unsupported" {
			for _, route := range routes {
				if route.ModelName != model.Name || route.Status != StatusActive {
					continue
				}
				provider, ok := s.store.GetProvider(route.ProviderID)
				if !ok || provider.Status != StatusActive {
					continue
				}
				if route.ProviderResourceID != "" {
					resource, exists := s.store.GetProviderResource(route.ProviderResourceID)
					if !exists || resource.Status != StatusActive {
						continue
					}
				}
				descriptor, ok := s.adapterRegistry.Describe(provider.Type)
				if !ok {
					continue
				}
				endpoints := ""
				blocked := false
				for _, upstream := range inventory {
					if upstream.ProviderID == route.ProviderID && upstream.UpstreamModel == route.ProviderModel {
						endpoints = upstream.Metadata["endpoints"]
						blocked = upstream.Status != StatusActive || upstream.Metadata["call_support"] == "unsupported"
						break
					}
				}
				if blocked {
					continue
				}
				protocols := adapterDescriptorRouteProtocolSet(descriptor)
				for _, operation := range modelAccessOperationCandidates(model.Modality) {
					protocol := operation
					if operation == "messages" {
						protocol = providerRouteProtocolAnthropic
					}
					if !protocols[protocol] {
						continue
					}
					if !accessEndpointDeclared(protocol, model.Metadata["endpoints"], endpoints) {
						continue
					}
					if isAudioMediaProtocol(protocol) && !adapterSupports(descriptor, mediaCapabilityForProtocol(protocol)) {
						continue
					}
					if model.Modality == "decision" && !adapterSupports(descriptor, AdapterCapabilitySystemOne) {
						continue
					}
					operations[operation] = true
				}
			}
		}
		views = append(views, modelAccessView{modelPricingView: modelPricingView{Model: model}, Operations: routeProtocolSetList(operations)})
	}
	return views
}

func modelAccessOperationCandidates(modality string) []string {
	switch modality {
	case "", "chat":
		return []string{"chat/completions", "responses", "messages"}
	case "embedding":
		return []string{"embeddings"}
	case "rerank":
		return []string{"rerank"}
	case "image":
		return []string{"images/generations", "images/edits", "images/variations", "responses", "chat/completions", "gemini"}
	case "audio":
		return []string{"audio/speech", "audio/transcriptions", "audio/translations", "responses", "chat/completions", "gemini"}
	case "video":
		return []string{"videos/generations", "responses", "gemini"}
	case "decision":
		return []string{"systemone"}
	default:
		return nil
	}
}

func accessEndpointDeclared(protocol string, declarations ...string) bool {
	for _, declaration := range declarations {
		if strings.TrimSpace(declaration) == "" {
			continue
		}
		endpoints := routeProtocolSet(strings.Split(declaration, ","))
		if protocol == "anthropic" && endpoints["messages"] {
			continue
		}
		if protocol == "gemini" && (endpoints["generateContent"] || endpoints["generatecontent"]) {
			continue
		}
		if !endpoints[protocol] {
			return false
		}
	}
	return true
}
